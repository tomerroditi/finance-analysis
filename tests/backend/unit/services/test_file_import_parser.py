"""Tests for reading uploaded CSV and XLSX files."""

from pathlib import Path
from typing import Any

import pytest

from backend.errors import ValidationException
from backend.services import file_import_parser
from backend.services.file_import_parser import ColumnMapping, parse_table, read_table

FIXTURES = Path(__file__).parent / "fixtures" / "imports"


def _single(**overrides: Any) -> ColumnMapping:
    """Mapping of a file with date, description and one amount column."""
    return ColumnMapping(
        **{
            "date_column": "date",
            "description_column": "description",
            "amount_column": "amount",
            **overrides,
        }
    )


def _split(**overrides: Any) -> ColumnMapping:
    """Mapping of a file that keeps money out and money in apart."""
    return ColumnMapping(
        **{
            "date_column": "date",
            "description_column": "description",
            "debit_column": "out",
            "credit_column": "in",
            "split": True,
            **overrides,
        }
    )


def _parse(text: str, mapping: ColumnMapping) -> file_import_parser.ParsedFile:
    """Parse CSV text."""
    return parse_table(read_table(text.encode(), "f.csv", mapping.skip_rows), mapping)


def _amounts(*cells: str, **overrides: Any) -> list[float]:
    """Read quoted amount cells through a one-column mapping."""
    lines = "\n".join(f'2026-03-01,x,"{cell}"' for cell in cells)
    parsed = _parse(f"date,description,amount\n{lines}\n", _single(**overrides))
    return [row["amount"] for row in parsed.rows]


def _dates(*cells: str, date_format: str = "auto") -> list[str]:
    """Read date cells."""
    lines = "\n".join(f"{cell},x,1" for cell in cells)
    parsed = _parse(
        f"date,description,amount\n{lines}\n", _single(date_format=date_format)
    )
    return [row["date"] for row in parsed.rows]


class TestFiles:
    """Whole files, as banks and spreadsheets write them."""

    @pytest.mark.parametrize(
        ("name", "count"), [("simple_signed.csv", 4), ("simple_signed.xlsx", 3)]
    )
    def test_csv_and_workbook_read_alike(self, name: str, count: int) -> None:
        """Both formats give the same rows; the workbook lacks the last one."""
        table = read_table((FIXTURES / name).read_bytes(), name)
        parsed = parse_table(table, _single())
        assert [(r["date"], r["description"], r["amount"]) for r in parsed.rows] == [
            ("2026-03-01", "Coffee shop", -12.5),
            ("2026-03-03", "Salary", 8500.0),
            ("2026-03-05", "Refund", 45.0),
            ("2026-03-07", "Gym membership", -180.0),
        ][:count]
        assert parsed.dropped_invalid == 0

    def test_lines_above_the_header_are_skipped(self) -> None:
        """A bank's banner does not become the header."""
        name = "simple_signed_with_banner.csv"
        raw = (FIXTURES / name).read_bytes()
        table = read_table(raw, name, skip_rows=4)
        assert list(table.columns) == ["date", "description", "amount"]
        assert len(parse_table(table, _single(skip_rows=4)).rows) == 2

    def test_hebrew_windows_encoding_with_debit_and_credit(self) -> None:
        """An older Hebrew export reads, with money out negative."""
        name = "hapoalim_style.csv"
        table = read_table((FIXTURES / name).read_bytes(), name, skip_rows=2)
        date, description, debit, credit = table.columns
        assert date == "תאריך"
        mapping = _split(
            date_column=date,
            description_column=description,
            debit_column=debit,
            credit_column=credit,
        )
        rows = parse_table(table, mapping).rows
        assert [r["date"] for r in rows] == ["2026-03-01", "2026-03-03", "2026-03-07"]
        assert [r["amount"] for r in rows] == [-12.5, 8500.0, -180.0]

    def test_unreadable_rows_are_counted(self) -> None:
        """A row without an amount is left out and reported."""
        name = "dd_mm_yyyy.csv"
        parsed = parse_table(
            read_table((FIXTURES / name).read_bytes(), name), _single()
        )
        assert len(parsed.rows) == 2
        assert parsed.dropped_invalid == 1

    def test_semicolons_and_byte_order_mark(self) -> None:
        """Excel's European CSV reads, and its first column keeps its name."""
        raw = "﻿date;description;amount\n2026-03-01;a,b;-1,50\n".encode()
        rows = parse_table(read_table(raw, "f.csv"), _single()).rows
        assert (rows[0]["description"], rows[0]["amount"]) == ("a,b", -1.5)

    def test_repeated_column_names_can_be_told_apart(self) -> None:
        """Two columns of one name become two names."""
        table = read_table(b"date,amount,amount\n2026-03-01,1,2\n", "f.csv")
        assert len(set(table.columns)) == 3

    def test_optional_columns_keep_leading_zeros(self) -> None:
        """An account number stays text, and a blank one is None."""
        parsed = _parse(
            "date,description,amount,acc\n2026-03-01,x,1,0042\n2026-03-02,y,1,\n",
            _single(account_number_column="acc"),
        )
        assert [r["account_number"] for r in parsed.rows] == ["0042", None]


class TestRefusals:
    """Files and mappings that cannot be read say so as a 400."""

    @pytest.mark.parametrize(
        ("raw", "name"),
        [(b"x", "f.pdf"), (b"not a workbook", "f.xlsx"), (b"", "f.csv")],
    )
    def test_unreadable_file(self, raw: bytes, name: str) -> None:
        """A wrong type, a damaged workbook and an empty file are refused."""
        with pytest.raises(ValidationException):
            read_table(raw, name)

    def test_too_many_rows(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """A file over the row cap is refused rather than cut short."""
        monkeypatch.setattr(file_import_parser, "MAX_ROWS", 1)
        with pytest.raises(ValidationException):
            read_table(b"a,b\n1,2\n3,4\n", "f.csv")

    def test_missing_column_is_named(self) -> None:
        """The message names the column the file lacks."""
        with pytest.raises(ValidationException, match="nope"):
            _parse("date,description,amount\n", _single(amount_column="nope"))

    def test_unfinished_mapping(self) -> None:
        """A mapping with no amount column cannot be used."""
        with pytest.raises(ValidationException):
            _parse("date,description,amount\n", _single(amount_column=""))


class TestAmounts:
    """Amounts in the shapes files hold them."""

    def test_written_forms(self) -> None:
        """Separators, the shekel sign and every way to write a minus."""
        cells = ("1,234.50", "₪ 20", "(30.00)", "40-", "−50", "+6", "7,5")
        assert _amounts(*cells) == [1234.5, 20.0, -30.0, -40.0, -50.0, 6.0, 7.5]

    def test_other_currencies_and_text_are_left_out(self) -> None:
        """Dollars are not counted as shekels."""
        assert _amounts("$5", "abc", "", "1") == [1.0]

    def test_positive_is_expense(self) -> None:
        """A file that writes spending as positive is flipped."""
        assert _amounts("10", "-3", positive_is_expense=True) == [-10.0, 3.0]

    @pytest.mark.parametrize("debit", ["12.5", "-12.5"])
    def test_debits_come_out_negative_either_way(self, debit: str) -> None:
        """A debit column is money out whether or not it carries a minus."""
        parsed = _parse(
            f"date,description,out,in\n2026-03-01,a,{debit},\n2026-03-02,b,,8\n",
            _split(),
        )
        assert [r["amount"] for r in parsed.rows] == [-12.5, 8.0]


class TestDates:
    """Dates in the shapes files hold them."""

    def test_ambiguous_dates_are_day_first(self) -> None:
        """Israeli exports write the day first."""
        assert _dates("01/03/2026", "02/03/2026") == ["2026-03-01", "2026-03-02"]

    def test_the_whole_column_decides(self) -> None:
        """One date that only fits month-first settles the rest."""
        assert _dates("03/01/2026", "03/25/2026") == ["2026-03-01", "2026-03-25"]

    def test_short_years_and_times(self) -> None:
        """A two-digit year and a trailing time still read."""
        assert _dates("01/03/26", "02/03/2026 14:30") == ["2026-03-01", "2026-03-02"]

    def test_excel_day_number(self) -> None:
        """Excel's day count converts from its own epoch."""
        assert _dates("46082", date_format="excel_serial") == ["2026-03-01"]
