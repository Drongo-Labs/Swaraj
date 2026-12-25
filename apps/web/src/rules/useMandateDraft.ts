import { useEffect, useMemo, useRef, useState } from "react";
import { isDraftDirty, type MandateDraftState } from "./draftModel.js";
import {
  createMandateController,
  defaultMandateTransport,
  type MandateController,
  type MandateTransport,
} from "./transport.js";
import type { StorageLike } from "./draftStorage.js";

export type MandateProjectRef = {
  slug: string;
  applicationId: string;
  displayName: string;
};

export type UseMandateDraftOptions = {
  project: MandateProjectRef;
  transport?: MandateTransport;
  storage?: StorageLike | null;
  onDirtyChange?: (dirty: boolean) => void;
};

export function useMandateDraft({
  project,
  transport = defaultMandateTransport,
  storage,
  onDirtyChange,
}: UseMandateDraftOptions) {
  const controllerRef = useRef<MandateController | null>(null);
  const transportRef = useRef(transport);

  if (!controllerRef.current || transportRef.current !== transport) {
    controllerRef.current?.dispose();
    transportRef.current = transport;
    controllerRef.current = createMandateController(
      transport,
      storage === undefined ? undefined : { storage },
    );
  }
  const controller = controllerRef.current;

  const [state, setState] = useState<MandateDraftState>(() => controller.getState());

  useEffect(() => {
    const unsub = controller.subscribe(setState);
    void controller.load(project.slug);
    return () => {
      unsub();
    };
  }, [controller, project.slug]);

  useEffect(() => {
    return () => {
      controller.dispose();
    };
  }, [controller]);

  const dirty = useMemo(() => isDraftDirty(state), [state]);

  // Notify parent workspace shell (Person 3's navigation prompt).
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  // Reset dirty flag on unmount.
  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  // Own browser-reload protection when standalone (ProjectWorkspace manages it when onDirtyChange is wired).
  useEffect(() => {
    if (!dirty || onDirtyChange || typeof window === "undefined") return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, onDirtyChange]);

  return {
    state,
    dirty,
    reload: controller.reload,
    updateVisual: controller.updateVisual,
    updateJson: controller.updateJson,
    switchMode: controller.switchMode,
    revertToLastValid: controller.revertToLastValid,
    discard: controller.discard,
    keepRecovered: controller.keepRecovered,
    discardRecovered: controller.discardRecovered,
    startWithStarter: () => controller.startWithStarter(project),
    save: controller.save,
    acceptProposal: controller.acceptProposal,
    publish: controller.publish,
    acceptServerAfterConflict: controller.acceptServerAfterConflict,
    dismissConflictKeepEdits: controller.dismissConflictKeepEdits,
  };
}
