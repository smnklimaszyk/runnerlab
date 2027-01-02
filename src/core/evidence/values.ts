/** Rule 0.2: the p% value of n sorted values is the ceil(p × n ÷ 100)-th, so always a value that occurred. */
export function valueAt(values: readonly number[], percent: number): number {
  const sorted = values.toSorted((a, b) => a - b)
  const value = sorted[Math.max(1, Math.ceil((percent * sorted.length) / 100)) - 1]
  if (value === undefined) throw new Error('valueAt: no values')
  return value
}

/** Rule 0.3: exactly half goes up. */
export function halfUp(value: number): number {
  return Math.floor(value + 0.5)
}
