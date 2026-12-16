import { AxiosErrorType } from "@/model/ApiError";
import { BoxedProduct } from "@/model/Batch";
import { Method, UnitChoice as Choice } from "@/model/Stock";
import { BADGE_EXPIRED_TOAST, ErrorToastArgs, GENERIC_MESSAGE, isLeftToTheScreen } from "./MovementErrorToast";
import { ScanGate } from "./ScanGate";

export type UnitChoiceState =
  | { kind: "closed" }
  | { kind: "loading" }
  | { kind: "open" | "sending"; code: string; stockId: number; designation: string; unit: number };

type UnitChoiceOptions = {
  gate: ScanGate;
  service: {
    findUnitChoice: (code: string) => Promise<BoxedProduct | null>;
    // Shows the movement's own toast, on success and on a refusal it knows.
    scan: (code: string, method: Method, force: boolean, choice: Choice, stockId: number) => Promise<unknown>;
  };
  isTracingEnabled: () => boolean;
  isBadgeValid: () => boolean;
  scanSent: () => void;
  now: () => number;
};

export type UnitChoiceFeedback = {
  onSucceeded: () => void;
  // A toast only for what the service left unsaid.
  onFailed: (toast?: ErrorToastArgs) => void;
};

export function createUnitChoice({ gate, service, isTracingEnabled, isBadgeValid, scanSent, now }: UnitChoiceOptions) {
  let state: UnitChoiceState = { kind: "closed" };
  // Bumped when the camera closes, so an answer to a request sent before does nothing.
  let generation = 0;
  const listeners = new Set<() => void>();

  const setState = (next: UnitChoiceState) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  // onNoSheet leaves the gate busy: the caller's own send frees it.
  const start = async (code: string, onNoSheet: () => void) => {
    const run = generation;
    setState({ kind: "loading" });
    let product: BoxedProduct | null;
    try {
      product = await service.findUnitChoice(code);
    } catch {
      product = null;
    }
    if (run !== generation) {
      return;
    }
    if (!product) {
      setState({ kind: "closed" });
      onNoSheet();
      return;
    }
    gate.alertOpened();
    setState({ kind: "open", code, ...product });
  };

  const cancel = () => {
    if (state.kind !== "open") {
      return;
    }
    gate.alertCancelled(now());
    setState({ kind: "closed" });
  };

  const choose = async (choice: Choice, { onSucceeded, onFailed }: UnitChoiceFeedback) => {
    if (state.kind !== "open") {
      return;
    }
    if (isTracingEnabled() && !isBadgeValid()) {
      cancel();
      onFailed(BADGE_EXPIRED_TOAST);
      return;
    }
    const run = generation;
    scanSent();
    gate.alertForced(now());
    setState({ ...state, kind: "sending" });
    try {
      await service.scan(state.code, Method.increase, false, choice, state.stockId);
    } catch (error) {
      if (run === generation) {
        gate.sendFinished(false);
        setState({ kind: "closed" });
        onFailed(isLeftToTheScreen((error as AxiosErrorType).response) ? [GENERIC_MESSAGE] : undefined);
      }
      return;
    }
    if (run !== generation) {
      return;
    }
    gate.sendFinished(true);
    setState({ kind: "closed" });
    onSucceeded();
  };

  const cameraClosed = () => {
    if (state.kind === "open") {
      cancel();
    } else if (state.kind === "loading" || state.kind === "sending") {
      generation += 1;
      gate.sendFinished(false);
      setState({ kind: "closed" });
    }
  };

  return {
    start: (code: string, onNoSheet: () => void) => void start(code, onNoSheet),
    choose: (choice: Choice, feedback: UnitChoiceFeedback) => void choose(choice, feedback),
    cancel,
    cameraClosed,
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type UnitChoiceController = ReturnType<typeof createUnitChoice>;
