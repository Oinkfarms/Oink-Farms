function installOinkFarmSheetEditAudit() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('Open the Oink Farms spreadsheet before installing the audit trigger.');

  ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === 'logOinkFarmSheetEdit')
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));

  ScriptApp.newTrigger('logOinkFarmSheetEdit')
    .forSpreadsheet(spreadsheet)
    .onEdit()
    .create();
}

function logOinkFarmSheetEdit(event) {
  if (!event || !event.range) return;
  const editedSheet = event.range.getSheet();
  if (editedSheet.getName() === 'Activity') return;

  const spreadsheet = event.source;
  const activitySheet = spreadsheet.getSheetByName('Activity');
  if (!activitySheet) throw new Error('The Activity tab is missing. Sign in to the Oink Farms admin portal first.');

  const singleCell = event.range.getNumRows() === 1 && event.range.getNumColumns() === 1;
  const email = event.user && event.user.getEmail
    ? event.user.getEmail()
    : Session.getActiveUser().getEmail();
  const details = {
    range: event.range.getA1Notation(),
    before: singleCell ? (event.oldValue ?? null) : 'Unavailable for multi-cell edits',
    after: singleCell ? (event.value ?? null) : event.range.getDisplayValues()
  };

  activitySheet.appendRow([
    Date.now(),
    new Date().toISOString(),
    email || 'Unavailable',
    'SHEET_EDIT',
    editedSheet.getName(),
    event.range.getA1Notation(),
    'Direct spreadsheet edit',
    JSON.stringify(details)
  ]);
}
