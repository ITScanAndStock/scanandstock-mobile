import { describe, expect, it, vi } from "vitest";
import { BoxedProduct } from "../../model/Batch";
import { Method, UnitChoice } from "../../model/Stock";
import { createScanGate, ScanGate } from "../ScanGate";
import { createUnitChoice } from "../UnitChoice";

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const CODE = "0103400930000123";
const BOXED: BoxedProduct = { stockId: 42, designation: "Fraise 856", unit: 10 };

function sendScan(gate: ScanGate) {
  for (let frame = 0; frame < 3; frame += 1) {
    gate.frame(CODE, 1000 + frame);
  }
  expect(gate.isBusy()).toBe(true);
}

function setup({ tracing = false, badgeValid = true } = {}) {
  const gate = createScanGate();
  const calls: string[] = [];
  const spy = <T extends unknown[]>(name: string, fn: (...args: T) => void) => (...args: T) => {
    calls.push(name);
    fn(...args);
  };
  const product = deferred<BoxedProduct | null>();
  const sends: Deferred<unknown>[] = [];
  const service = {
    findUnitChoice: vi.fn((_code: string) => product.promise),
    scan: vi.fn((_code: string, _method: Method, _force: boolean, _choice: UnitChoice, _stockId: number) => {
      calls.push("scan");
      const send = deferred<unknown>();
      sends.push(send);
      return send.promise;
    }),
  };
  const onNoSheet = vi.fn();
  const onSucceeded = vi.fn();
  const onFailed = vi.fn();
  const scanSent = vi.fn();
  const instrumentedGate: ScanGate = {
    ...gate,
    alertOpened: spy("alertOpened", gate.alertOpened),
    alertCancelled: spy("alertCancelled", gate.alertCancelled),
    alertForced: spy("alertForced", gate.alertForced),
    sendFinished: spy("sendFinished", gate.sendFinished),
  };
  const choice = createUnitChoice({
    gate: instrumentedGate,
    service,
    isTracingEnabled: () => tracing,
    isBadgeValid: () => badgeValid,
    scanSent: spy("scanSent", scanSent),
    now: () => 5000,
  });
  const feedback = { onSucceeded: spy("onSucceeded", onSucceeded), onFailed: spy("onFailed", onFailed) };
  sendScan(gate);
  return {
    gate,
    calls,
    product,
    sends,
    service,
    onNoSheet,
    onSucceeded,
    onFailed,
    scanSent,
    choice,
    start: () => choice.start(CODE, spy("onNoSheet", onNoSheet)),
    choose: (picked: UnitChoice) => choice.choose(picked, feedback),
  };
}

function closeAndReopenCamera(harness: ReturnType<typeof setup>) {
  harness.choice.cameraClosed();
  harness.gate.cameraClosed(6000);
  harness.gate.cameraReopened();
}

async function openSheet(harness: ReturnType<typeof setup>) {
  harness.start();
  harness.product.resolve(BOXED);
  await flush();
}

describe("createUnitChoice", () => {
  it("opens the sheet on a product sold by the box, without sending (catches: movement sent before the choice, sheet opened without the gate's alert)", async () => {
    const harness = setup();

    harness.start();
    expect(harness.choice.getState()).toEqual({ kind: "loading" });
    expect(harness.service.findUnitChoice).toHaveBeenCalledWith(CODE);
    harness.product.resolve(BOXED);
    await flush();

    expect(harness.choice.getState()).toEqual({ kind: "open", code: CODE, stockId: 42, designation: "Fraise 856", unit: 10 });
    expect(harness.calls).toEqual(["alertOpened"]);
    expect(harness.service.scan).not.toHaveBeenCalled();
    expect(harness.onNoSheet).not.toHaveBeenCalled();
    expect(harness.gate.isBusy()).toBe(true);
  });

  it.each(["unit", "box"] as const)("sends one stock entry by the %s once chosen: scanSent, alertForced, the send, sendFinished, then onSucceeded (catches: choice not passed on, stockId of the asked product not sent, direction read elsewhere, alertForced dropped)", async (picked) => {
    const harness = setup();
    await openSheet(harness);

    harness.choose(picked);
    expect(harness.choice.getState()).toEqual({ kind: "sending", code: CODE, stockId: 42, designation: "Fraise 856", unit: 10 });
    harness.sends[0].resolve({ message: "Produit ajouté" });
    await flush();

    expect(harness.service.scan).toHaveBeenCalledTimes(1);
    expect(harness.service.scan).toHaveBeenCalledWith(CODE, Method.increase, false, picked, 42);
    expect(harness.calls).toEqual(["alertOpened", "scanSent", "alertForced", "scan", "sendFinished", "onSucceeded"]);
    // Catches: a second toast on top of the service's.
    expect(harness.onSucceeded).toHaveBeenCalledWith();
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
    expect(harness.gate.isBusy()).toBe(false);
  });

  it("sends once when a choice is pressed again while the first send is pending (catches: double-press guard dropped, two units added)", async () => {
    const harness = setup();
    await openSheet(harness);

    harness.choose("unit");
    harness.choose("unit");
    harness.choose("box");

    expect(harness.service.scan).toHaveBeenCalledTimes(1);
  });

  it("cancels without sending and frees the gate (catches: cancel that sends, alertCancelled dropped)", async () => {
    const harness = setup();
    await openSheet(harness);

    harness.choice.cancel();

    expect(harness.calls).toEqual(["alertOpened", "alertCancelled"]);
    expect(harness.service.scan).not.toHaveBeenCalled();
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
    expect(harness.gate.isBusy()).toBe(false);
  });

  it.each([
    ["finds no product sold by the box", (harness: ReturnType<typeof setup>) => harness.product.resolve(null)],
    ["fails", (harness: ReturnType<typeof setup>) => harness.product.reject(new Error("timeout"))],
  ])("tells there is no sheet when the reading %s, sends nothing and keeps the gate busy for the caller's send (catches: gate freed before that send, so the same code is scanned twice)", async (_, answer) => {
    const harness = setup();

    harness.start();
    answer(harness);
    await flush();

    expect(harness.calls).toEqual(["onNoSheet"]);
    expect(harness.service.scan).not.toHaveBeenCalled();
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
    expect(harness.gate.isBusy()).toBe(true);
  });

  it.each([
    ["succeeds", (harness: ReturnType<typeof setup>) => harness.product.resolve(BOXED)],
    ["finds nothing", (harness: ReturnType<typeof setup>) => harness.product.resolve(null)],
    ["fails", (harness: ReturnType<typeof setup>) => harness.product.reject(new Error("timeout"))],
  ])("frees the gate when the camera closes during the reading, and a reading that then %s does nothing (catches: late-answer guard dropped on that path)", async (_, answer) => {
    const harness = setup();
    harness.start();

    closeAndReopenCamera(harness);
    expect(harness.gate.isBusy()).toBe(false);
    answer(harness);
    await flush();

    expect(harness.calls).toEqual(["sendFinished"]);
    expect(harness.service.scan).not.toHaveBeenCalled();
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
    expect(harness.gate.isBusy()).toBe(false);
  });

  it("cancels the open sheet when the camera closes, and a choice made after sends nothing (catches: nothing called on close, sheet left answerable)", async () => {
    const harness = setup();
    await openSheet(harness);

    closeAndReopenCamera(harness);
    harness.choose("unit");

    expect(harness.calls).toEqual(["alertOpened", "alertCancelled"]);
    expect(harness.service.scan).not.toHaveBeenCalled();
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
    expect(harness.gate.isBusy()).toBe(false);
  });

  it.each([
    ["answer", (send: Deferred<unknown>) => send.resolve({ message: "Produit ajouté" })],
    ["refusal", (send: Deferred<unknown>) => send.reject({ response: { status: 400, data: {} }, message: "refused" })],
  ])("frees the gate when the camera closes during the send, and a late %s calls nothing (catches: sendFinished skipped, late-answer guard on one path only)", async (_, settle) => {
    const harness = setup();
    await openSheet(harness);
    harness.choose("unit");

    closeAndReopenCamera(harness);
    expect(harness.gate.isBusy()).toBe(false);
    settle(harness.sends[0]);
    await flush();

    expect(harness.calls).toEqual(["alertOpened", "scanSent", "alertForced", "scan", "sendFinished"]);
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
  });

  it("closes on an expired badge when the account traces, and sends nothing (catches: sent anyway, alertCancelled dropped)", async () => {
    const harness = setup({ tracing: true, badgeValid: false });
    await openSheet(harness);

    harness.choose("unit");

    expect(harness.service.scan).not.toHaveBeenCalled();
    expect(harness.calls).toEqual(["alertOpened", "alertCancelled", "onFailed"]);
    expect(harness.onFailed).toHaveBeenCalledWith(["Scannez votre badge, puis rescannez le produit.", "Badge expiré"]);
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
    expect(harness.gate.isBusy()).toBe(false);
  });

  it.each([
    ["without a badge when the account does not trace", { tracing: false, badgeValid: false }],
    ["with a valid badge when the account traces", { tracing: true, badgeValid: true }],
  ])("sends %s (catches: badge checked alone, tracing checked alone)", async (_, account) => {
    const harness = setup(account);
    await openSheet(harness);

    harness.choose("unit");

    expect(harness.service.scan).toHaveBeenCalledWith(CODE, Method.increase, false, "unit", 42);
  });

  it("frees the gate on a refusal the service already told, without a second toast (catches: gate left busy, double toast)", async () => {
    const harness = setup();
    await openSheet(harness);

    harness.choose("unit");
    harness.sends[0].reject({
      response: { status: 400, data: { errorMessage: "Produit périmé", code: 0 } },
      config: { headers: {} },
      message: "refused",
    });
    await flush();

    expect(harness.calls.slice(-2)).toEqual(["sendFinished", "onFailed"]);
    expect(harness.onFailed).toHaveBeenCalledWith(undefined);
    expect(harness.onSucceeded).not.toHaveBeenCalled();
    expect(harness.choice.getState()).toEqual({ kind: "closed" });
    expect(harness.gate.isBusy()).toBe(false);
  });

  it.each([
    ["an expiry conflict (409)", { status: 409, data: {} }],
    ["a batch choice (222)", { status: 400, data: { errorMessage: "RUPTURE STOCK : <br/>Fraise 856", code: 222 } }],
  ])("shows the generic message on %s, which the service leaves unsaid (catches: refusal with no message at all)", async (_, response) => {
    const harness = setup();
    await openSheet(harness);

    harness.choose("box");
    harness.sends[0].reject({ response, config: { headers: {} }, message: "refused" });
    await flush();

    expect(harness.onFailed).toHaveBeenCalledWith(["Erreur lors du scan du produit"]);
    expect(harness.gate.isBusy()).toBe(false);
  });

  it("tells its subscribers each change of state, until they unsubscribe (catches: a change not notified, so the sheet never shows)", async () => {
    const harness = setup();
    const seen: string[] = [];
    const unsubscribe = harness.choice.subscribe(() => seen.push(harness.choice.getState().kind));

    await openSheet(harness);
    harness.choose("unit");
    unsubscribe();
    harness.sends[0].resolve({ message: "Produit ajouté" });
    await flush();

    expect(seen).toEqual(["loading", "open", "sending"]);
  });
});
