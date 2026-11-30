"""Readable workbooks with literal text, bounded numeric precision and raw sheets."""
from decimal import Decimal, InvalidOperation
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


def number(value):
    """Keep long decimal values as exact text instead of rounding them in Excel."""
    if value is None or str(value).strip()=='':return ''
    try:decimal=Decimal(str(value))
    except InvalidOperation:return str(value)
    if not decimal.is_finite() or len(decimal.as_tuple().digits)>15:return str(value)
    return int(decimal) if decimal==decimal.to_integral_value() else float(decimal)


def append(sheet,values):
    sheet.append(values)
    for cell in sheet[sheet.max_row]:
        if isinstance(cell.value,str):cell.data_type='s'


def decorate(sheet):
    sheet.freeze_panes='A2';sheet.auto_filter.ref=sheet.dimensions
    for cell in sheet[1]:
        cell.font=Font(bold=True,color='FFFFFF');cell.fill=PatternFill('solid',fgColor='146D51')
        cell.alignment=Alignment(vertical='center',wrap_text=True)
    sheet.row_dimensions[1].height=30
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.alignment=Alignment(vertical='top',wrap_text=True)
            if isinstance(cell.value,str):cell.data_type='s'
            elif isinstance(cell.value,(int,float)):cell.number_format='#,##0' if float(cell.value).is_integer() else '#,##0.######'
    for column in sheet.columns:
        size=max((len(str(c.value or ''))+sum(1 for char in str(c.value or '') if ord(char)>255) for c in column),default=12)
        sheet.column_dimensions[get_column_letter(column[0].column)].width=min(70,max(16,size+2))
