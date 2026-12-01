export interface StandardizedLinearModel {
  mean: number[];
  std: number[];
  coef: number[];
}

function solve(matrix: number[][], values: number[]) {
  const size = values.length;
  const augmented = matrix.map((row, index) => [...row, values[index]]);

  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(augmented[row][column]) > Math.abs(augmented[pivot][column])) pivot = row;
    }
    [augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]];
    const divisor = augmented[column][column];
    if (Math.abs(divisor) < 1e-12) throw new Error("Training data does not contain enough variation.");
    for (let index = column; index <= size; index += 1) augmented[column][index] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = augmented[row][column];
      for (let index = column; index <= size; index += 1) {
        augmented[row][index] -= factor * augmented[column][index];
      }
    }
  }

  return augmented.map((row) => row[size]);
}

export function fitStandardizedLinearModel(
  features: number[][],
  targets: number[],
  ridge = 1e-3,
): StandardizedLinearModel {
  if (features.length === 0 || features.length !== targets.length || !Number.isFinite(ridge) || ridge < 0) {
    throw new Error("Linear regression requires matching, non-empty training rows and a valid ridge value.");
  }
  const featureCount = features[0].length;
  if (featureCount === 0
    || features.some((row) => row.length !== featureCount || row.some((value) => !Number.isFinite(value)))
    || targets.some((value) => !Number.isFinite(value))) {
    throw new Error("Linear regression training data must contain finite values with a consistent feature count.");
  }

  const means = Array(featureCount).fill(0) as number[];
  const deviations = Array(featureCount).fill(0) as number[];
  for (let column = 0; column < featureCount; column += 1) {
    means[column] = features.reduce((sum, row) => sum + row[column], 0) / features.length;
    deviations[column] = Math.sqrt(
      features.reduce((sum, row) => sum + (row[column] - means[column]) ** 2, 0) / features.length,
    ) || 1;
  }

  const standardized = features.map((row) => [1, ...row.map((value, index) => (
    (value - means[index]) / deviations[index]
  ))]);
  const width = featureCount + 1;
  const gram = Array.from({ length: width }, () => Array(width).fill(0) as number[]);
  const targetProducts = Array(width).fill(0) as number[];
  standardized.forEach((row, rowIndex) => {
    for (let left = 0; left < width; left += 1) {
      targetProducts[left] += row[left] * targets[rowIndex];
      for (let right = 0; right < width; right += 1) {
        gram[left][right] += row[left] * row[right];
      }
    }
  });
  for (let index = 1; index < width; index += 1) gram[index][index] += ridge * features.length;

  return { mean: means, std: deviations, coef: solve(gram, targetProducts) };
}

export function predictStandardizedLinearModel(model: StandardizedLinearModel, features: number[]) {
  if (features.length !== model.mean.length || features.some((value) => !Number.isFinite(value))) {
    throw new Error("Prediction features must be finite and match the trained model.");
  }
  return Math.max(0, model.coef[0] + features.reduce(
    (sum, value, index) => sum + model.coef[index + 1] * ((value - model.mean[index]) / model.std[index]),
    0,
  ));
}
