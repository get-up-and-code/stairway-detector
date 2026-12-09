export function riskSizedQuantity(definition, equity, entryPrice, stop) {
  if (definition.riskPerTradePct == null) return Infinity;
  return entryPrice > stop ? (equity * (definition.riskPerTradePct / 100)) / (entryPrice - stop) : 0;
}
