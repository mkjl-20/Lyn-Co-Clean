export interface SurveyMetricSummary {
  responses: number;
  mean: number | null;
}

export interface SurveyAuditSummary {
  respondentGroup: "Customers" | "Staff and administrator";
  responses: number;
  phase: "post-test";
  postWaitMinutes?: SurveyMetricSummary;
  postQueueExperience: SurveyMetricSummary;
  lynqExperience: SurveyMetricSummary;
  manualProcessComparison: SurveyMetricSummary;
  rawResponsesStored: false;
}

function parseDelimitedRows(contents: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < contents.length; index += 1) {
    const character = contents[index];
    if (quoted) {
      if (character === "\"" && contents[index + 1] === "\"") {
        cell += "\"";
        index += 1;
      } else if (character === "\"") {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === "\"" && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (character === delimiter) {
      row.push(cell);
      cell = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && contents[index + 1] === "\n") index += 1;
      row.push(cell);
      cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
    } else {
      cell += character;
    }
  }

  if (quoted) throw new Error("Survey file has an incomplete quoted field.");
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value.trim() !== "")) rows.push(row);
  }
  return rows;
}

function numericValue(row: string[], index: number, minimum: number, maximum: number) {
  const rawValue = row[index]?.trim();
  if (!rawValue) return null;
  const value = Number(rawValue);
  return Number.isFinite(value) && value >= minimum && value <= maximum ? value : null;
}

function summarizeRatings(rows: string[][], columnIndices: number[]): SurveyMetricSummary {
  const values = rows.flatMap((row) =>
    columnIndices
      .map((index) => numericValue(row, index, 1, 5))
      .filter((value): value is number => value !== null)
  );
  return {
    responses: values.length,
    mean: values.length
      ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 100) / 100
      : null,
  };
}

function summarizeWaits(rows: string[][], columnIndex: number): SurveyMetricSummary {
  const values = rows
    .map((row) => numericValue(row, columnIndex, 0, 1440))
    .filter((value): value is number => value !== null);
  return {
    responses: values.length,
    mean: values.length
      ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 100) / 100
      : null,
  };
}

export function buildSurveyAuditSummary(contents: string): SurveyAuditSummary {
  const cleanContents = contents.replace(/^\uFEFF/, "");
  const customerPrefix = "A3. Experience with the Queue Process (same statements as the pre-test) [";
  const staffPrefix = "B2. Queue Operations (same statements as the pre-test) [";
  const headerLine = cleanContents.split(/\r?\n/).find((line) =>
    /respondent code/i.test(line) && (line.includes(customerPrefix) || line.includes(staffPrefix))
  );
  if (!headerLine) throw new Error("Survey file must include the post-test survey column headers.");

  const rows = parseDelimitedRows(cleanContents, headerLine.includes("\t") ? "\t" : ",");
  const headerIndex = rows.findIndex((row) => row.some((cell) => /^respondent code$/i.test(cell.trim())));
  if (headerIndex < 0) throw new Error("Survey file must include the respondent code column.");

  const headers = rows[headerIndex].map((value) => value.trim());
  const indices = (prefix: string) => headers.flatMap((header, index) => header.startsWith(prefix) ? [index] : []);
  const staff = indices(staffPrefix).length > 0;
  const queueIndices = indices(staff ? staffPrefix : customerPrefix);
  const experienceIndices = indices(staff ? "B3. Experience Using LynQ [" : "A4. Experience Using LynQ [");
  const comparisonIndices = indices(staff
    ? "B4. Comparison with the Previous Manual Process ["
    : "A5. Comparison with the Previous Manual Process [");
  const waitIndices = staff ? [] : indices("CW1. In your own estimate");
  const waitIndex = waitIndices[waitIndices.length - 1];
  const ratings = [...queueIndices, ...experienceIndices, ...comparisonIndices];
  const postRows = rows.slice(headerIndex + 1).filter((row) =>
    ratings.some((index) => numericValue(row, index, 1, 5) !== null)
    || (waitIndex !== undefined && numericValue(row, waitIndex, 0, 1440) !== null)
  );
  if (!postRows.length || postRows.length > 5000) {
    throw new Error("Survey file must contain between 1 and 5,000 post-test responses.");
  }

  return {
    respondentGroup: staff ? "Staff and administrator" : "Customers",
    phase: "post-test",
    responses: postRows.length,
    ...(waitIndex === undefined ? {} : { postWaitMinutes: summarizeWaits(postRows, waitIndex) }),
    postQueueExperience: summarizeRatings(postRows, queueIndices),
    lynqExperience: summarizeRatings(postRows, experienceIndices),
    manualProcessComparison: summarizeRatings(postRows, comparisonIndices),
    rawResponsesStored: false,
  };
}
