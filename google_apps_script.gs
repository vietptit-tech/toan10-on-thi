function doPost(e) {
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    if (sheet.getLastRow() === 0) {
      sheet.appendRow([
        "Thời gian nộp",
        "Họ và tên",
        "Lớp",
        "Tên đề",
        "Tổng điểm TN (/7)",
        "Phần I (/3)",
        "Phần II (/2)",
        "Phần III (/2)",
        "Thời gian làm (giây)",
        "Số lần rời tab"
      ]);
    }
    var data = JSON.parse(e.postData.contents);
    sheet.appendRow([
      new Date(),
      data.name || "",
      data.className || "",
      data.examTitle || "",
      data.total7 || 0,
      data.p1 || 0,
      data.p2 || 0,
      data.p3 || 0,
      data.elapsedSeconds || 0,
      data.tabSwitches || 0
    ]);
    return ContentService.createTextOutput(JSON.stringify({ ok: true }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
