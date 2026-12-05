import {
  loadMandateWorkspace,
  publishMandateDraft,
  saveMandateDraft,
} from "../api.js";
import type { MandateTransport } from "./controller.js";

export {
  createMandateController,
  type MandateController,
  type MandateControllerOptions,
  type MandateListener,
  type MandateTransport,
} from "./controller.js";

export const defaultMandateTransport: MandateTransport = {
  loadWorkspace: (slug, signal) => loadMandateWorkspace(slug, signal),
  saveDraft: (slug, mandate, expectedDraftRevision) =>
    saveMandateDraft(slug, mandate, expectedDraftRevision),
  publishDraft: (slug, draftRevision, expectedActiveHash) =>
    publishMandateDraft(slug, draftRevision, expectedActiveHash),
};
