type MovementError = {
  response?: { status: number; data: unknown };
  badgeSent: boolean;
  tracingEnabled: boolean;
};

export type ErrorToastArgs = [message: string, title?: string, durationMs?: number];

export const GENERIC_MESSAGE = "Erreur lors du scan du produit";
export const BADGE_EXPIRED_TOAST: ErrorToastArgs = ["Scannez votre badge, puis rescannez le produit.", "Badge expiré"];
const KIT_OUT_OF_STOCK_HEADER = "RUPTURE STOCK :";
const BADGE_TOAST_MS = 6000;
const BATCH_CHOICE_CODE = 222;

function apiMessage(data: unknown): string | null {
  if (typeof data !== "object" || data === null || !("errorMessage" in data)) {
    return null;
  }
  return typeof data.errorMessage === "string" ? data.errorMessage : null;
}

function apiMessageToast(message: string): ErrorToastArgs {
  const lines = message.split("<br/>");
  if (lines[0].trim() === KIT_OUT_OF_STOCK_HEADER) {
    return [lines.slice(1).join("\n"), "Rupture de stock"];
  }
  return [lines.join("\n")];
}

function badgeRefusalToast(badgeSent: boolean, tracingEnabled: boolean): ErrorToastArgs {
  if (badgeSent) {
    return [
      "Touchez la pastille de votre badge pour le retirer, puis scannez un badge actif.",
      "Badge refusé",
      BADGE_TOAST_MS,
    ];
  }
  if (tracingEnabled) {
    return ["Scannez votre badge puis recommencez.", "Badge requis", BADGE_TOAST_MS];
  }
  return [
    "Le traçage par badge est activé sur votre compte : déconnectez-vous puis reconnectez-vous.",
    "Badge requis",
    BADGE_TOAST_MS,
  ];
}

export function isBatchChoiceRequired(response: MovementError["response"]): boolean {
  if (response?.status !== 400) {
    return false;
  }
  const { data } = response;
  return typeof data === "object" && data !== null && "code" in data && data.code === BATCH_CHOICE_CODE;
}

export function isLeftToTheScreen(response: MovementError["response"]): boolean {
  return response?.status === 409 || isBatchChoiceRequired(response);
}

export function movementErrorToast({ response, badgeSent, tracingEnabled }: MovementError): ErrorToastArgs | null {
  if (!response) {
    // The stock may have moved server-side, so the scan is never replayed.
    return [
      "Le scan a peut-être été enregistré : vérifiez le stock avant de scanner à nouveau.",
      "Pas de réponse du serveur",
    ];
  }
  if (isLeftToTheScreen(response)) {
    return null;
  }
  if (response.status === 417) {
    return badgeRefusalToast(badgeSent, tracingEnabled);
  }
  if (response.status === 400) {
    const message = apiMessage(response.data);
    if (message) {
      return apiMessageToast(message);
    }
  }
  return [GENERIC_MESSAGE];
}
