export interface ResponseBaseline {
  modelTurnCount: number;
  lastResponseText: string;
}

export interface ResponseSnapshot {
  baseline: ResponseBaseline;
  currentText: string;
  currentModelTurnCount: number;
  currentElementChanged: boolean;
  streamingActive: boolean;
  stableForMs: number;
  stablePollCount: number;
  notStreamingPollCount: number;
  generationAlreadyStarted?: boolean;
  completionSignal?: boolean;
}

export interface ResponseDecision {
  generationStarted: boolean;
  completed: boolean;
}

export function evaluateResponseSnapshot(snapshot: ResponseSnapshot): ResponseDecision {
  const normalizedText = snapshot.currentText.trim();
  const hasNewText = normalizedText.length > 10 &&
    normalizedText !== snapshot.baseline.lastResponseText.trim();
  const generationStarted = Boolean(
    snapshot.generationAlreadyStarted ||
    snapshot.currentModelTurnCount > snapshot.baseline.modelTurnCount ||
    snapshot.currentElementChanged ||
    hasNewText
  );

  return {
    generationStarted,
    completed:
      generationStarted &&
      hasNewText && normalizedText.length >= 50 &&
      !snapshot.streamingActive &&
      snapshot.stableForMs >= (snapshot.completionSignal ? 3000 : 12000) &&
      snapshot.stablePollCount >= (snapshot.completionSignal ? 2 : 4) &&
      snapshot.notStreamingPollCount >= 3
  };
}
