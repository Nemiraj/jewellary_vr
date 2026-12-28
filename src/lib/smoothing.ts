/**
 * Adaptive 1€ (One-Euro) low-pass filter for real-time AR tracking.
 * Strongly damps micro-jitter when the head is still while opening up
 * cutoff frequency immediately during fast head motion to prevent lag.
 */
export class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  private prevTimestampMs: number | null = null;
  private prevValue: number | null = null;
  private prevDeriv = 0;

  constructor(minCutoff = 1.4, beta = 0.015, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(cutoff: number, dtSec: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dtSec);
  }

  filter(value: number, timestampMs: number): number {
    if (this.prevTimestampMs === null || this.prevValue === null) {
      this.prevTimestampMs = timestampMs;
      this.prevValue = value;
      this.prevDeriv = 0;
      return value;
    }

    const dtSec = Math.max((timestampMs - this.prevTimestampMs) / 1000, 1 / 120);
    this.prevTimestampMs = timestampMs;

    const rawDeriv = (value - this.prevValue) / dtSec;
    const aDeriv = this.alpha(this.dCutoff, dtSec);
    const smoothedDeriv = aDeriv * rawDeriv + (1 - aDeriv) * this.prevDeriv;
    this.prevDeriv = smoothedDeriv;

    const cutoff = this.minCutoff + this.beta * Math.abs(smoothedDeriv);
    const aVal = this.alpha(cutoff, dtSec);
    const filtered = aVal * value + (1 - aVal) * this.prevValue;
    this.prevValue = filtered;
    return filtered;
  }

  reset(): void {
    this.prevTimestampMs = null;
    this.prevValue = null;
    this.prevDeriv = 0;
  }
}

export class OneEuroFilter2D {
  private readonly fx: OneEuroFilter;
  private readonly fy: OneEuroFilter;

  constructor(minCutoff = 1.4, beta = 0.015, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter(minCutoff, beta, dCutoff);
  }

  filter(x: number, y: number, timestampMs: number): { x: number; y: number } {
    return {
      x: this.fx.filter(x, timestampMs),
      y: this.fy.filter(y, timestampMs),
    };
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
  }
}
