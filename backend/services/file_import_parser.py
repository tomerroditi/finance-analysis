"""Turn an uploaded CSV or XLSX file into transaction rows.

Given a file's bytes and the user's column mapping, returns rows with a date,
a description, a signed amount and whichever optional fields were mapped. No
database and no other I/O.
"""

import io
import math
import re
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

import pandas as pd

from backend.constants.dates import MAX_YEAR, MIN_YEAR
from backend.errors import ValidationException

#: Rows read from one file. Far past any statement, and it bounds what a
#: highly compressed workbook can expand into.
MAX_ROWS = 50_000

#: Order decides an ambiguous column: day first, as Israeli exports write it.
DATE_FORMATS: dict[str, str] = {
    "iso": "%Y-%m-%d",
    "dd/mm/yyyy": "%d/%m/%Y",
    "mm/dd/yyyy": "%m/%d/%Y",
    "dd-mm-yyyy": "%d-%m-%Y",
    "dd.mm.yyyy": "%d.%m.%Y",
}
AUTO_FORMAT = "auto"
EXCEL_SERIAL_FORMAT = "excel_serial"

_EXCEL_EPOCH = date(1899, 12, 30)
#: What a spreadsheet or bank adds around a number: spaces, the shekel sign
#: and the invisible direction marks.
_AMOUNT_NOISE = re.compile("[\\s₪‎‏‪-‮⁦-⁩]")
_DECIMAL_COMMA = re.compile(r"^\d+,\d{1,2}$")
_NUMBER = re.compile(r"^(\d+\.?\d*|\.\d+)$")


@dataclass(frozen=True)
class ColumnMapping:
    """Which column of the file holds each field.

    Attributes
    ----------
    date_column, description_column : str
        Columns every import needs.
    date_format : str
        ``"auto"``, ``"excel_serial"`` or a key of :data:`DATE_FORMATS`.
    amount_column : str
        The signed amount, when the file has one amount column.
    positive_is_expense : bool
        The amount column writes spending as a positive number.
    debit_column, credit_column : str
        Money out and money in, when the file keeps them apart.
    split : bool
        Read the debit and credit columns instead of the amount one.
    skip_rows : int
        Lines above the header.
    category_column, tag_column, account_number_column : str
        Optional fields; empty when the file has none.
    """

    date_column: str
    description_column: str
    date_format: str = AUTO_FORMAT
    amount_column: str = ""
    positive_is_expense: bool = False
    debit_column: str = ""
    credit_column: str = ""
    split: bool = False
    skip_rows: int = 0
    category_column: str = ""
    tag_column: str = ""
    account_number_column: str = ""

    @classmethod
    def from_dict(cls, stored: dict[str, Any]) -> "ColumnMapping":
        """Read the shape the API takes and ``imported_accounts`` stores."""

        def column(field: str) -> str:
            return (stored.get(field) or {}).get("column") or ""

        amount = stored.get("amount") or {}
        return cls(
            date_column=column("date"),
            description_column=column("description"),
            date_format=(stored.get("date") or {}).get("format") or AUTO_FORMAT,
            amount_column=amount.get("column") or "",
            positive_is_expense=amount.get("sign_convention") == "positive_is_expense",
            debit_column=amount.get("debit_column") or "",
            credit_column=amount.get("credit_column") or "",
            split=amount.get("mode") == "split",
            skip_rows=stored.get("skip_rows") or 0,
            category_column=column("category"),
            tag_column=column("tag"),
            account_number_column=column("account_number"),
        )

    @property
    def required_columns(self) -> list[str]:
        """The columns an import cannot do without; an unpicked one is empty."""
        amounts = (
            [self.debit_column, self.credit_column]
            if self.split
            else [self.amount_column]
        )
        return [self.date_column, self.description_column, *amounts]

    @property
    def is_complete(self) -> bool:
        """Whether every required column has been picked."""
        return all(self.required_columns)


@dataclass(frozen=True)
class ParsedFile:
    """What a file came to.

    Attributes
    ----------
    rows : list[dict[str, Any]]
        One dict per usable row: ``date`` (``YYYY-MM-DD``), ``description``,
        ``amount``, ``category``, ``tag`` and ``account_number``, the last
        three ``None`` when absent.
    dropped_invalid : int
        Rows left out for having no readable date or amount.
    """

    rows: list[dict[str, Any]]
    dropped_invalid: int


def read_table(raw: bytes, filename: str, skip_rows: int = 0) -> pd.DataFrame:
    """Read a file's cells, with its header as column names.

    CSV cells stay text, so an account number keeps its leading zeros.
    Workbook cells keep the type Excel gave them. Empty rows are left out.

    Parameters
    ----------
    raw : bytes
        The file's content.
    filename : str
        Its name; the extension picks the reader.
    skip_rows : int, optional
        Lines above the header. Default 0.

    Returns
    -------
    pd.DataFrame
        The file's rows.

    Raises
    ------
    ValidationException
        If the file is neither ``.csv`` nor ``.xlsx``, cannot be read, or has
        more than :data:`MAX_ROWS` rows.
    """
    extension = filename.lower().rsplit(".", 1)[-1]
    if extension not in ("csv", "xlsx"):
        raise ValidationException("Only .csv and .xlsx files can be imported")
    try:
        table = (
            _read_csv(raw, skip_rows)
            if extension == "csv"
            else pd.read_excel(
                io.BytesIO(raw),
                skiprows=skip_rows,
                nrows=MAX_ROWS + 1,
                dtype=object,
                engine="openpyxl",
            )
        )
    except Exception as exc:
        # openpyxl and pandas fail in a dozen ways on a damaged file, and
        # every one of them means the same thing to the user.
        raise ValidationException(
            "The file could not be read. Check that it is a valid CSV or XLSX "
            "file, and how many rows to skip above the column names."
        ) from exc
    if len(table) > MAX_ROWS:
        raise ValidationException(f"A file can hold at most {MAX_ROWS:,} rows")
    table.columns = _unique_names([str(column).strip() for column in table.columns])
    return table.dropna(how="all").reset_index(drop=True)


def parse_table(table: pd.DataFrame, mapping: ColumnMapping) -> ParsedFile:
    """Read a file's rows through a column mapping.

    Parameters
    ----------
    table : pd.DataFrame
        What :func:`read_table` returned.
    mapping : ColumnMapping
        The user's mapping.

    Returns
    -------
    ParsedFile
        The usable rows, and how many had no readable date or amount.

    Raises
    ------
    ValidationException
        If a required column was not picked, or a picked one is not in the
        file.
    """
    if not mapping.is_complete:
        raise ValidationException(
            "Pick the date, description and amount columns before importing"
        )
    _require_columns(table, mapping)

    rows = [
        {
            "date": when,
            "description": description or "",
            "amount": amount,
            "category": category,
            "tag": tag,
            "account_number": number,
        }
        for when, description, amount, category, tag, number in zip(
            _parse_dates(list(table[mapping.date_column]), mapping.date_format),
            _texts(table, mapping.description_column),
            _amounts(table, mapping),
            _texts(table, mapping.category_column),
            _texts(table, mapping.tag_column),
            _texts(table, mapping.account_number_column),
            strict=True,
        )
        if when is not None and amount is not None
    ]
    return ParsedFile(rows=rows, dropped_invalid=len(table) - len(rows))


def _read_csv(raw: bytes, skip_rows: int) -> pd.DataFrame:
    """Read a CSV written as UTF-8 or, as older Hebrew exports are, Windows-1255."""
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1255")
    header = text.splitlines()[skip_rows]
    return pd.read_csv(
        io.StringIO(text),
        skiprows=skip_rows,
        nrows=MAX_ROWS + 1,
        dtype=str,
        sep=max(",;\t", key=header.count),
    )


def _unique_names(names: list[str]) -> list[str]:
    """Give repeated names a number, so picking a column by name means one column."""
    seen: Counter[str] = Counter()
    unique = []
    for name in names:
        seen[name] += 1
        unique.append(name if seen[name] == 1 else f"{name} ({seen[name]})")
    return unique


def _require_columns(table: pd.DataFrame, mapping: ColumnMapping) -> None:
    """Refuse a mapping that names a column the file does not have."""
    picked = [
        *mapping.required_columns,
        mapping.category_column,
        mapping.tag_column,
        mapping.account_number_column,
    ]
    missing = [column for column in picked if column and column not in table.columns]
    if missing:
        raise ValidationException(
            f"The file has no column named: {', '.join(missing)}. "
            "Edit the account's column mapping and try again."
        )


def _texts(table: pd.DataFrame, column: str) -> list[str | None]:
    """Return a column's cells as trimmed text, ``None`` where blank or unmapped."""
    if not column:
        return [None] * len(table)
    return [_text(value) for value in table[column]]


def _text(value: Any) -> str | None:
    """Return one cell as trimmed text, or ``None`` when it is blank."""
    if pd.isna(value):
        return None
    if isinstance(value, float) and value.is_integer():
        # Excel can hand back an account number as 1234.0.
        value = int(value)
    return str(value).strip() or None


def _parse_dates(values: list[Any], date_format: str) -> list[str | None]:
    """Read a date column, choosing its format first when that is ``auto``."""
    if date_format == AUTO_FORMAT:
        date_format = max(
            DATE_FORMATS,
            key=lambda name: sum(_parse_date(v, name) is not None for v in values),
        )
    return [_parse_date(value, date_format) for value in values]


def _parse_date(value: Any, date_format: str) -> str | None:
    """Return one cell as ``YYYY-MM-DD``, or ``None`` when it is not a date."""
    if pd.isna(value):
        return None
    parsed: date | None
    if isinstance(value, datetime):
        parsed = value.date()
    elif isinstance(value, date):
        parsed = value
    elif date_format == EXCEL_SERIAL_FORMAT:
        try:
            parsed = _EXCEL_EPOCH + timedelta(days=int(float(value)))
        except (TypeError, ValueError, OverflowError):
            return None
    else:
        # Some exports write a time beside the date, some a two-digit year.
        day = re.split(r"[\sT]", str(value).strip(), maxsplit=1)[0]
        pattern = DATE_FORMATS[date_format]
        parsed = _strptime(day, pattern) or _strptime(day, pattern.replace("%Y", "%y"))
    if parsed is None or not MIN_YEAR <= parsed.year <= MAX_YEAR:
        return None
    return parsed.isoformat()


def _strptime(text: str, pattern: str) -> date | None:
    """Parse ``text`` with ``pattern``, or return ``None``."""
    try:
        return datetime.strptime(text, pattern).date()
    except ValueError:
        return None


def _amounts(table: pd.DataFrame, mapping: ColumnMapping) -> list[float | None]:
    """Return each row's signed amount: negative for money out."""
    if not mapping.split:
        amounts = [_parse_amount(value) for value in table[mapping.amount_column]]
        if not mapping.positive_is_expense:
            return amounts
        return [None if amount is None else 0.0 - amount for amount in amounts]

    debits = [_parse_amount(value) for value in table[mapping.debit_column]]
    credited = [_parse_amount(value) for value in table[mapping.credit_column]]
    if all(debit is None or debit <= 0 for debit in debits):
        # The file already writes its debits as negative numbers.
        debits = [None if debit is None else -debit for debit in debits]
    return [
        None
        if debit is None and credit is None
        else round((credit or 0.0) - (debit or 0.0), 4)
        for debit, credit in zip(debits, credited, strict=True)
    ]


def _parse_amount(value: Any) -> float | None:
    """Read one amount as a bank or spreadsheet writes it.

    Takes thousands separators, a shekel sign, a minus on either side and
    parentheses for a negative. Another currency's sign makes the cell
    unreadable: counting dollars as shekels would be worse than dropping it.

    Parameters
    ----------
    value : Any
        The cell.

    Returns
    -------
    float or None
        The amount, or ``None`` when the cell is blank or not an amount.
    """
    if pd.isna(value) or isinstance(value, bool):
        return None
    if isinstance(value, int | float):
        return float(value) if math.isfinite(value) else None
    text = _AMOUNT_NOISE.sub("", str(value)).replace("−", "-")
    negative = False
    if text.startswith("(") and text.endswith(")"):
        negative, text = True, text[1:-1]
    elif text.startswith("-") or text.endswith("-"):
        negative, text = True, text.strip("-")
    text = text.removeprefix("+")
    text = (
        text.replace(",", ".") if _DECIMAL_COMMA.match(text) else text.replace(",", "")
    )
    if not _NUMBER.match(text):
        return None
    amount = float(text)
    if not math.isfinite(amount):
        return None
    return -amount if negative else amount
