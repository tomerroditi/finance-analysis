"""Imported account API routes.

Accounts whose transactions come from CSV or XLSX files the user uploads.
"""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, Response, UploadFile
from pydantic import Field, ValidationError
from sqlalchemy.orm import Session

from backend.dependencies import get_database
from backend.errors import ValidationException
from backend.routes.schemas import ApiRequestModel
from backend.services.imported_accounts_service import (
    MAX_FILE_BYTES,
    ImportedAccountsService,
)

router = APIRouter()

_TEMPLATE_CSV = (
    "date,description,amount\n"
    "2026-03-01,Coffee shop,-12.50\n"
    "2026-03-03,Salary,8500.00\n"
    "2026-03-07,Gym membership,-180.00\n"
)

ColumnName = Annotated[str, Field(max_length=500)]
AccountLabel = Annotated[str, Field(min_length=1, max_length=100)]


class DateColumn(ApiRequestModel):
    """The date column and how its dates are written."""

    column: ColumnName = ""
    format: Literal[
        "auto",
        "iso",
        "dd/mm/yyyy",
        "mm/dd/yyyy",
        "dd-mm-yyyy",
        "dd.mm.yyyy",
        "excel_serial",
    ] = "auto"


class RequiredColumn(ApiRequestModel):
    """A column every import needs; empty until picked."""

    column: ColumnName = ""


class OptionalColumn(ApiRequestModel):
    """A column the file may not have."""

    column: ColumnName | None = None


class SingleAmount(ApiRequestModel):
    """One signed amount column."""

    mode: Literal["single"]
    column: ColumnName = ""
    sign_convention: Literal["positive_is_income", "positive_is_expense"] = (
        "positive_is_income"
    )


class SplitAmount(ApiRequestModel):
    """Money out and money in, each in a column of its own."""

    mode: Literal["split"]
    debit_column: ColumnName = ""
    credit_column: ColumnName = ""


class ColumnMappingModel(ApiRequestModel):
    """Which column of the file holds each field."""

    skip_rows: int = Field(default=0, ge=0, le=100)
    date: DateColumn
    description: RequiredColumn
    amount: Annotated[SingleAmount | SplitAmount, Field(discriminator="mode")]
    category: OptionalColumn = OptionalColumn()
    tag: OptionalColumn = OptionalColumn()
    account_number: OptionalColumn = OptionalColumn()


class CreateImportedAccountRequest(ApiRequestModel):
    """Request body for adding an imported account."""

    service: Literal["banks", "credit_cards", "cash"]
    provider: AccountLabel
    account_name: AccountLabel
    mapping: ColumnMappingModel


class UpdateMappingRequest(ApiRequestModel):
    """Request body for replacing an account's column mapping."""

    mapping: ColumnMappingModel


def _read(file: UploadFile) -> bytes:
    """Return an upload's content, reading no further than the size cap."""
    return file.file.read(MAX_FILE_BYTES + 1)


@router.get("/")
def get_imported_accounts(
    db: Session = Depends(get_database),
) -> list[dict[str, Any]]:
    """Get every account fed by uploaded files."""
    return ImportedAccountsService(db).list_accounts()


@router.post("/")
def create_imported_account(
    request: CreateImportedAccountRequest,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Add an account to upload files to.

    Raises
    ------
    ValidationException
        400 when a name is blank or a required column was not picked.
    EntityAlreadyExistsException
        409 when an account already goes by these names.
    """
    return ImportedAccountsService(db).create(
        service=request.service,
        provider=request.provider,
        account_name=request.account_name,
        mapping=request.mapping.model_dump(),
    )


@router.post("/preview")
def preview_import(
    file: UploadFile = File(...),
    mapping: str = Form(...),
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Show a file's columns and its first rows as they would be imported.

    ``mapping`` is the column mapping as JSON, finished or not. Stores nothing.

    Raises
    ------
    ValidationException
        400 when the mapping or the file cannot be read.
    """
    try:
        parsed = ColumnMappingModel.model_validate_json(mapping)
    except ValidationError as exc:
        raise ValidationException("The column mapping is not valid") from exc
    return ImportedAccountsService(db).preview(
        _read(file), file.filename or "", parsed.model_dump()
    )


@router.get("/template")
def download_template() -> Response:
    """Download an example CSV to fill in."""
    return Response(
        content=_TEMPLATE_CSV,
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="transactions-template.csv"'
        },
    )


@router.put("/{account_id}")
def update_imported_account_mapping(
    account_id: int,
    request: UpdateMappingRequest,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Replace an account's column mapping, for its next file.

    Raises
    ------
    EntityNotFoundException
        404 when there is no such account.
    """
    return ImportedAccountsService(db).update_mapping(
        account_id, request.mapping.model_dump()
    )


@router.delete("/{account_id}")
def delete_imported_account(
    account_id: int,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Remove an account and every transaction imported into it.

    Raises
    ------
    EntityNotFoundException
        404 when there is no such account.
    """
    return ImportedAccountsService(db).delete(account_id)


@router.post("/{account_id}/upload")
def upload_file(
    account_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_database),
) -> dict[str, int]:
    """Import a file's new transactions into an account.

    Raises
    ------
    EntityNotFoundException
        404 when there is no such account.
    ValidationException
        400 when the file cannot be read or lacks a mapped column.
    """
    return ImportedAccountsService(db).import_file(
        account_id, _read(file), file.filename or ""
    )
