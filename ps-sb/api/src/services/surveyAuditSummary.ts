export interface SurveyMetricSummary {
  responses: number;
  mean: number | null;
}

export interface SurveyAuditSummary {
  responses: number;
  pairedWaitResponses: number;
  preWaitMinutes: SurveyMetricSummary;
  postWaitMinutes: SurveyMetricSummary;
  preQueueExperience: SurveyMetricSummary;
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
  const lines = cleanContents.split(/\r?\n/);
  const headerLine = lines.find((line) => /respondent code/i.test(line) && /CW1\./i.test(line));
  if (!headerLine) throw new Error("Survey file must include the pre/post survey column headers.");
  const delimiter = headerLine.includes("\t") ? "\t" : ",";
  const rows = parseDelimitedRows(cleanContents, delimiter);
  const headerIndex = rows.findIndex((row) =>
    row.some((value) => /^respondent code$/i.test(value.trim()))
    && row.some((value) => /^CW1\./i.test(value.trim()))
  );
  if (headerIndex < 0) throw new Error("Survey file must include the respondent code and wait-time columns.");

  const headers = rows[headerIndex].map((value) => value.trim());
  const surveyRows = rows.slice(headerIndex + 1);
  if (surveyRows.length === 0 || surveyRows.length > 5000) {
    throw new Error("Survey file must contain between 1 and 5,000 responses.");
  }
  const waitIndices = headers.flatMap((header, index) =>
    /^CW1\. In your own estimate/i.test(header) ? [index] : []
  );
  if (waitIndices.length < 2) throw new Error("Survey file must include both pre-test and post-test wait-time columns.");

  const ratingIndices = (prefix: string) => headers.flatMap((header, index) =>
    header.startsWith(prefix) ? [index] : []
  );
  const preQueueIndices = ratingIndices("A3. Experience with the Current Queue Process [");
  const postQueueIndices = ratingIndices("A3. Experience with the Queue Process (same statements as the pre-test) [");
  const lynqIndices = ratingIndices("A4. Experience Using LynQ [");
  const comparisonIndices = ratingIndices("A5. Comparison with the Previous Manual Process [");
  const preWaitMinutes = summarizeWaits(surveyRows, waitIndices[0]);
  const postWaitMinutes = summarizeWaits(surveyRows, waitIndices[1]);
  if (preWaitMinutes.responses === 0 || postWaitMinutes.responses === 0) {
    throw new Error("Survey file must include numeric pre-test and post-test wait times.");
  }

  const pairedWaitResponses = surveyRows.filter((row) =>
    numericValue(row, waitIndices[0], 0, 1440) !== null
    && numericValue(row, waitIndices[1], 0, 1440) !== null
  ).length;

  return {
    responses: surveyRows.length,
    pairedWaitResponses,
    preWaitMinutes,
    postWaitMinutes,
    preQueueExperience: summarizeRatings(surveyRows, preQueueIndices),
    postQueueExperience: summarizeRatings(surveyRows, postQueueIndices),
    lynqExperience: summarizeRatings(surveyRows, lynqIndices),
    manualProcessComparison: summarizeRatings(surveyRows, comparisonIndices),
    rawResponsesStored: false,
  };
}
