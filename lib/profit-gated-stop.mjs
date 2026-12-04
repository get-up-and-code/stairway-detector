// Estimate proceeds at the stop price using the exit model used by the backtest.
export function stopLocksInProfit(stop, position, fee = 0, slip = 0) {
  const basis = position.averageEntryPrice ?? position.entryPrice ?? position.basis;
  const entryFee = position.remainingEntryFee ?? position.entryFee ?? 0;
  const netExitPrice = stop * (1 - slip) * (1 - fee);
  return position.quantity > 0 && netExitPrice - basis > entryFee / position.quantity + 1e-9;
}
