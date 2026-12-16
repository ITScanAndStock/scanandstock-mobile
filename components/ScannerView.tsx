// import react
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Ref } from "react";

// import react native
import {
  Alert,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  Vibration,
  View,
} from "react-native";

// import expo
import {
  BarcodeScanningResult,
  CameraView,
  useCameraPermissions,
} from "expo-camera";
import { GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

// import components
import CloseIcon from "../assets/images/figma/close.svg";
import InformationBanner from "@/components/ui-components/InformationBanner";
import { BARCODE_SCANNER_SETTINGS } from "@/constants/barcodes";
import { colors } from "@/constants/colors";
import { useAccount } from "@/context/AccountContext";
import { AxiosErrorType } from "@/model/ApiError";
import BatchService from "@/services/BatchService";
import { isBatchChoiceRequired } from "@/services/MovementErrorToast";
import ToastService from "@/services/ToastService";
import HeaderStore from "@/state/HeaderStore";
import RememberedBatchStore from "@/state/RememberedBatchStore";
import BatchSheet from "./BatchSheet";
import CameraPermissionRequest from "./CameraPermissionRequest";
import MouvementButton from "./MouvementButton";
import ScanBadge from "./ScanBadge";
import ScanLoader from "./ScanLoader";
import { ROUND_BUTTON } from "./RoundButton";
import TorchButton from "./TorchButton";
import UnitSheet from "./UnitSheet";
import Viewfinder from "./Viewfinder";
import ZoomResetButton from "./ZoomResetButton";
import { useCameraControls } from "../hooks/useCameraControls";
import { useScanSounds } from "../hooks/useScanSounds";
import { useStats } from "../hooks/useStats";
import { Method } from "../model/Stock";
import ProductService from "../services/ProductService";
import { movementDirection } from "../services/MovementDirection";
import { BatchChoiceFeedback, createBatchChoice } from "../services/BatchChoice";
import { createScanGate } from "../services/ScanGate";
import { UnitChoiceFeedback, createUnitChoice } from "../services/UnitChoice";

const INITIAL_METHOD = Method.decrease;
const BANNER_DURATION_MS = 5000;
const OVERLAY_CARD_MAX_WIDTH = 560;
const SCAN_CANCELLED_MESSAGE = "Vous avez annulé le scan";

export type ScannerViewHandle = {
  open: () => void;
  close: () => void;
};

type ScannerViewProps = {
  active: boolean;
  onClose: () => void;
  ref?: Ref<ScannerViewHandle>;
};

export default function ScannerView({ active, onClose, ref }: ScannerViewProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const activeRef = useRef(active);
  const insets = useSafeAreaInsets();
  const [scanGate] = useState(createScanGate);
  const cameraControls = useCameraControls();
  const { opened: cameraOpened, closed: cameraClosed } = cameraControls;

  const sounds = useScanSounds();

  const { afterWrite, movements } = useStats();
  const [method, setMethod] = useState(INITIAL_METHOD);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isBadgeProcessing, setIsBadgeProcessing] = useState(false);
  const [showBanner, setShowBanner] = useState(false);
  const { isTracingEnabled, activeAccount, getBadge, isBadgeValid, scanSent } = useAccount();

  const bannerTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const badgeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const badgeProcessingRef = useRef(false);
  const badgeRequestInFlightRef = useRef(false);
  const openCountRef = useRef(0);
  const [batchChoice] = useState(() =>
    createBatchChoice({
      gate: scanGate,
      service: BatchService,
      rememberedBatches: RememberedBatchStore,
      isTracingEnabled: HeaderStore.isTracingEnabled,
      isBadgeValid,
      scanSent,
      now: Date.now,
    }),
  );
  const batchState = useSyncExternalStore(batchChoice.subscribe, batchChoice.getState);
  const [unitChoice] = useState(() =>
    createUnitChoice({
      gate: scanGate,
      service: {
        findUnitChoice: (code) => BatchService.findUnitChoice(code),
        scan: (code, method, force, choice, stockId) => ProductService.scan(code, method, force, choice, stockId),
      },
      isTracingEnabled: HeaderStore.isTracingEnabled,
      isBadgeValid,
      scanSent,
      now: Date.now,
    }),
  );
  const unitState = useSyncExternalStore(unitChoice.subscribe, unitChoice.getState);
  const activeAccountId = activeAccount?.id;

  const batchFeedback = useMemo<BatchChoiceFeedback>(
    () => ({
      onSucceeded: ({ message }) => {
        ToastService.success(message.split("<br/>")[0], "Succès");
        afterWrite();
        Vibration.vibrate(100);
        sounds.success();
      },
      onFailed: (...toast) => {
        ToastService.error(...toast);
        Vibration.vibrate(100);
        sounds.error();
      },
    }),
    [afterWrite, sounds],
  );

  const unitFeedback = useMemo<UnitChoiceFeedback>(
    () => ({
      onSucceeded: () => {
        afterWrite();
        Vibration.vibrate(100);
        sounds.success();
      },
      onFailed: (toast) => {
        if (toast) {
          ToastService.error(...toast);
        }
        Vibration.vibrate(100);
        sounds.error();
      },
    }),
    [afterWrite, sounds],
  );

  const cancelUnitChoice = useCallback(() => {
    if (unitChoice.getState().kind !== "open") {
      return;
    }
    unitChoice.cancel();
    ToastService.info(SCAN_CANCELLED_MESSAGE);
  }, [unitChoice]);

  const lastScan = movements[0] ?? null;
  const lastScanDirection = lastScan ? movementDirection(lastScan) : null;

  const handleMethodChange = useCallback((newMethod: Method) => {
    setMethod(newMethod);

    if (newMethod === Method.decrease) {
      setShowBanner(true);
      if (bannerTimeoutRef.current) {
        clearTimeout(bannerTimeoutRef.current);
      }
      bannerTimeoutRef.current = setTimeout(() => {
        setShowBanner(false);
      }, BANNER_DURATION_MS);
    } else {
      setShowBanner(false);
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      open: () => {
        activeRef.current = true;
        openCountRef.current += 1;
        scanGate.cameraReopened();
        cameraOpened();
        handleMethodChange(INITIAL_METHOD);
        cameraRef.current?.resumePreview();
      },
      close: () => {
        activeRef.current = false;
        batchChoice.cameraClosed();
        unitChoice.cameraClosed();
        scanGate.cameraClosed(Date.now());
        cameraClosed();
        for (const timer of [bannerTimeoutRef, badgeTimeoutRef]) {
          if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
          }
        }
        badgeProcessingRef.current = false;
        setIsBadgeProcessing(false);
        cameraRef.current?.pausePreview();
      },
    }),
    [handleMethodChange, scanGate, batchChoice, unitChoice, cameraOpened, cameraClosed],
  );

  const handleCameraReady = () => {
    if (!activeRef.current) {
      cameraRef.current?.pausePreview();
    }
  };

  const handleBadgeConnexion = async ({ data }: BarcodeScanningResult) => {
    if (badgeProcessingRef.current || badgeRequestInFlightRef.current || isBadgeValid()) return;

    badgeProcessingRef.current = true;
    setIsBadgeProcessing(true);
    Vibration.vibrate(100);
    const openCount = openCountRef.current;
    badgeRequestInFlightRef.current = true;
    let connected: boolean;
    try {
      connected = await getBadge(data);
    } finally {
      badgeRequestInFlightRef.current = false;
    }
    if (connected) {
      scanGate.badgeConnected(data, Date.now());
      sounds.success();
    } else {
      sounds.error();
    }

    // close() already released the lock; after a reopen it belongs to the new connection.
    if (!activeRef.current || openCountRef.current !== openCount) return;
    badgeTimeoutRef.current = setTimeout(() => {
      onClose();
      badgeProcessingRef.current = false;
      setIsBadgeProcessing(false);
    }, 800);
  };

  const handleBarcodeScanned = useCallback(
    async (result: BarcodeScanningResult) => {
      const decision = scanGate.frame(result.data, Date.now());

      if (decision.kind === "ignore") {
        if (__DEV__ && decision.reason === "invalid") {
          console.warn("⚠️ Code-barres invalide (longueur):", result.data);
        }
        return;
      }

      const cleanedCode = decision.code;

      const sendScan = (force: boolean) => {
        setIsProcessing(true);
        const openCount = openCountRef.current;

        Vibration.vibrate(100);

        scanSent();
        ProductService.scan(cleanedCode, method, force)
          .then(() => {
            scanGate.sendFinished(true);
            afterWrite();
            sounds.success();
          })
          .catch((error: AxiosErrorType) => {
            if (__DEV__) {
              console.error("❌ Erreur lors du scan:", error);
              console.warn("erreur repéré : ", error);
            }

            if (error.response?.status === 409) {
              scanGate.alertOpened();
              Alert.alert(
                "Attention : péremption plus proche détectée",
                "Un autre lot de ce produit expire avant celui-ci. Voulez-vous tout de même sortir ce lot ?",
                [
                  {
                    text: "Annuler",
                    style: "cancel",
                    onPress: () => {
                      scanGate.alertCancelled(Date.now());
                      ToastService.info(SCAN_CANCELLED_MESSAGE);
                    },
                  },
                  {
                    text: "Forcer la sortie",
                    style: "destructive",
                    onPress: () => {
                      scanGate.alertForced(Date.now());
                      sendScan(true);
                    },
                  },
                ],
                // Android drops cancelable for an alert raised in the background, so Back can still close it.
                { cancelable: false, onDismiss: () => scanGate.alertCancelled(Date.now()) },
              );
            } else if (isBatchChoiceRequired(error.response)) {
              if (activeRef.current && openCountRef.current === openCount) {
                batchChoice.start(cleanedCode, batchFeedback);
              } else {
                scanGate.sendFinished(false);
              }
            } else {
              scanGate.sendFinished(false);
              sounds.error();
            }
          })
          .finally(() => {
            setIsProcessing(false);
          });
      };

      if (method === Method.increase) {
        unitChoice.start(cleanedCode, () => sendScan(false));
      } else {
        sendScan(false);
      }
    },
    [scanGate, batchChoice, batchFeedback, unitChoice, method, afterWrite, sounds, scanSent],
  );

  const handleScan = ({ data, bounds }: BarcodeScanningResult) => {
    if (!cameraControls.accepts(bounds)) return;
    if (!activeRef.current || badgeProcessingRef.current) return;
    if (isTracingEnabled && !isBadgeValid()) {
      if (!scanGate.isBusy()) {
        handleBadgeConnexion({ data } as BarcodeScanningResult);
      }
    } else {
      handleBarcodeScanned({ data } as BarcodeScanningResult);
    }
  };

  useEffect(() => {
    if (batchState.kind !== "open") {
      return;
    }
    // Registered after the home screen's handler, so Back closes the sheet before the camera.
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      batchChoice.cancel();
      return true;
    });
    return () => subscription.remove();
  }, [batchState.kind, batchChoice]);

  useEffect(() => {
    if (unitState.kind !== "open") {
      return;
    }
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      cancelUnitChoice();
      return true;
    });
    return () => subscription.remove();
  }, [unitState.kind, cancelUnitChoice]);

  // The remembered batch belongs to the account and the session: forgotten on a switch and at logout.
  useEffect(
    () => () => {
      batchChoice.cameraClosed();
      unitChoice.cameraClosed();
      batchChoice.forgetRememberedBatches();
    },
    [batchChoice, unitChoice, activeAccountId],
  );

  useEffect(() => {
    return () => {
      if (bannerTimeoutRef.current) {
        clearTimeout(bannerTimeoutRef.current);
      }
      if (badgeTimeoutRef.current) {
        clearTimeout(badgeTimeoutRef.current);
      }
    };
  }, []);

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <CameraPermissionRequest onRequest={requestPermission}>
        <Pressable
          style={[styles.closeBtn, styles.permissionCloseBtn, { bottom: 16 + insets.bottom }]}
          onPress={onClose}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Fermer la caméra"
        >
          <CloseIcon width={22} height={22} accessible={false} />
        </Pressable>
      </CameraPermissionRequest>
    );
  }

  return (
    <View style={styles.container}>
      <GestureDetector gesture={cameraControls.pinch}>
        <CameraView
          ref={cameraRef}
          active={active}
          enableTorch={cameraControls.torch}
          zoom={cameraControls.zoom}
          style={styles.camera}
          onCameraReady={handleCameraReady}
          barcodeScannerSettings={BARCODE_SCANNER_SETTINGS}
          onBarcodeScanned={handleScan}
        />
      </GestureDetector>

      <View
        style={[styles.overlay, { paddingBottom: 16 + insets.bottom }]}
        pointerEvents={active ? "box-none" : "none"}
      >
        <View style={styles.topRow} pointerEvents="box-none">
          <View style={styles.accountChip} accessible={true} accessibilityLabel={`Compte actif: ${activeAccount?.name}`}>
            <Text style={styles.accountChipText} numberOfLines={1}>
              {activeAccount?.name ?? "Compte"}
            </Text>
          </View>
          <ScanBadge tone="overlay" />
        </View>

        {showBanner && method === Method.decrease ? (
          <View style={styles.bannerWrap}>
            <View style={styles.bannerCard}>
              <InformationBanner title="Attention la sortie de stock est activée" />
            </View>
          </View>
        ) : null}

        <Viewfinder onLayout={cameraControls.onFrameLayout} />

        <View style={styles.bottomBlock}>
          {lastScan && lastScanDirection ? (
            <View
              style={styles.lastScanCard}
              accessible={true}
              accessibilityLabel={`Dernier scan: ${lastScan.designation}, ${lastScanDirection.label}`}
            >
              <View style={styles.lastScanText}>
                <Text style={styles.lastScanLabel}>Dernier scan</Text>
                <Text style={styles.lastScanName} numberOfLines={1}>
                  {lastScan.designation}
                </Text>
              </View>
              <View
                style={[
                  styles.lastScanBadge,
                  lastScanDirection.increase ? styles.lastScanBadgeIn : styles.lastScanBadgeOut,
                ]}
              >
                <Text
                  style={[
                    styles.lastScanBadgeText,
                    lastScanDirection.increase ? styles.lastScanBadgeTextIn : styles.lastScanBadgeTextOut,
                  ]}
                >
                  {lastScanDirection.label}
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.controlsRow}>
            <MouvementButton method={method} setMethod={handleMethodChange} />
            <TorchButton on={cameraControls.torch} onPress={cameraControls.toggleTorch} />
            {cameraControls.zoomed ? <ZoomResetButton onPress={cameraControls.resetZoom} /> : null}
            <Pressable
              style={styles.closeBtn}
              onPress={onClose}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Fermer la caméra"
            >
              <CloseIcon width={22} height={22} accessible={false} />
            </Pressable>
          </View>
        </View>
      </View>

      {batchState.kind === "open" || batchState.kind === "sending" ? (
        <BatchSheet
          designation={batchState.designation}
          batches={batchState.batches}
          onWithdraw={(batch) => batchChoice.withdraw(batch, batchFeedback)}
          onCancel={batchChoice.cancel}
        />
      ) : null}

      {unitState.kind === "open" || unitState.kind === "sending" ? (
        <UnitSheet
          designation={unitState.designation}
          unit={unitState.unit}
          onChoose={(choice) => unitChoice.choose(choice, unitFeedback)}
          onCancel={cancelUnitChoice}
        />
      ) : null}

      <ScanLoader
        visible={
          isProcessing ||
          isBadgeProcessing ||
          batchState.kind === "loading" ||
          batchState.kind === "sending" ||
          unitState.kind === "loading" ||
          unitState.kind === "sending"
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.DARK,
    justifyContent: "center",
  },
  camera: {
    ...StyleSheet.absoluteFill,
  },
  overlay: {
    flex: 1,
    justifyContent: "space-between",
    paddingHorizontal: 16,
    zIndex: 30,
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    // Root layout already reserves the status-bar inset — keep a tiny gap only.
    paddingTop: 8,
  },
  accountChip: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    backgroundColor: colors.PILL_OVERLAY,
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "55%",
  },
  accountChipText: {
    color: colors.WHITE,
    fontSize: 14,
    fontFamily: "SemiBold",
  },
  bannerWrap: {
    position: "absolute",
    top: 110,
    left: 16,
    right: 16,
    alignItems: "center",
  },
  bannerCard: {
    width: "100%",
    maxWidth: OVERLAY_CARD_MAX_WIDTH,
  },
  bottomBlock: {
    gap: 12,
  },
  lastScanCard: {
    alignSelf: "center",
    width: "100%",
    maxWidth: OVERLAY_CARD_MAX_WIDTH,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.WHITE,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  lastScanText: {
    flex: 1,
  },
  lastScanLabel: {
    color: colors.MUTED,
    fontSize: 12,
    fontFamily: "SemiBold",
  },
  lastScanName: {
    color: colors.DARK,
    fontSize: 14,
    fontFamily: "SemiBold",
  },
  lastScanBadge: {
    minWidth: 52,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  lastScanBadgeIn: {
    backgroundColor: colors.INCREASE_BG,
  },
  lastScanBadgeOut: {
    backgroundColor: colors.DECREASE_BG,
  },
  lastScanBadgeText: {
    fontSize: 14,
    fontFamily: "SemiBold",
  },
  lastScanBadgeTextIn: {
    color: colors.INCREASE_TEXT,
  },
  lastScanBadgeTextOut: {
    color: colors.DECREASE_TEXT,
  },
  controlsRow: {
    alignSelf: "center",
    width: "100%",
    maxWidth: OVERLAY_CARD_MAX_WIDTH,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  permissionCloseBtn: {
    position: "absolute",
    right: 16,
  },
  closeBtn: {
    ...ROUND_BUTTON,
    backgroundColor: colors.WHITE,
  },
});
