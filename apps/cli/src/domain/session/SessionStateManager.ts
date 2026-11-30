// Session State Manager
//
// Centralized state management with transition logging.

import type { Logger } from "@/infra/logger/Logger";

import type { SessionState, StateTransition } from "./SessionState";
import { createInitialState, reduceState } from "./SessionState";

export interface StateListener {
  (state: SessionState, transition: StateTransition, prevState: SessionState): void;
}

export interface SessionStateManager {
  getState(): SessionState;
  dispatch(transition: StateTransition): void;
  subscribe(listener: StateListener): () => void;
  initialize(
    defaultProvider: string,
    defaultAnimeProvider: string,
    initialProfiles: {
      anime: import("../../services/persistence/ConfigService").MediaLanguageProfile;
      series: import("../../services/persistence/ConfigService").MediaLanguageProfile;
      movie: import("../../services/persistence/ConfigService").MediaLanguageProfile;
    },
    defaultYoutubeProvider?: string,
  ): void;
}

export interface SessionStateManagerDeps {
  logger: Logger;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function definedKeys(value: Record<string, unknown>): string[] {
  return Object.keys(value).filter((key) => value[key] !== undefined);
}

function equalSessionValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => equalSessionValue(value, right[index]))
    );
  }
  if (!isPlainRecord(left) || !isPlainRecord(right)) return false;
  const leftKeys = definedKeys(left);
  const rightKeys = definedKeys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => key in right && equalSessionValue(left[key], right[key]))
  );
}

function equivalentSessionState(left: SessionState, right: SessionState): boolean {
  if (Object.is(left, right)) return true;
  const leftKeys = Object.keys(left) as (keyof SessionState)[];
  const rightKeys = Object.keys(right) as (keyof SessionState)[];
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => equalSessionValue(left[key], right[key]));
}

export class SessionStateManagerImpl implements SessionStateManager {
  private state: SessionState = createInitialState(
    "videasy",
    "allanime",
    {
      anime: { audio: "original", subtitle: "en" },
      series: { audio: "original", subtitle: "none" },
      movie: { audio: "original", subtitle: "en" },
    },
    "youtube",
  );
  private listeners = new Set<StateListener>();

  constructor(private deps: SessionStateManagerDeps) {}

  initialize(
    defaultProvider: string,
    defaultAnimeProvider: string,
    initialProfiles: {
      anime: import("../../services/persistence/ConfigService").MediaLanguageProfile;
      series: import("../../services/persistence/ConfigService").MediaLanguageProfile;
      movie: import("../../services/persistence/ConfigService").MediaLanguageProfile;
    },
    defaultYoutubeProvider = "youtube",
  ): void {
    this.state = createInitialState(
      defaultProvider,
      defaultAnimeProvider,
      initialProfiles,
      defaultYoutubeProvider,
    );
    this.deps.logger.info("Session state initialized", {
      defaultProvider,
      defaultAnimeProvider,
      defaultYoutubeProvider,
    });
  }

  getState(): SessionState {
    return this.state;
  }

  dispatch(transition: StateTransition): void {
    const prevState = this.state;
    const nextState = reduceState(prevState, transition);
    if (equivalentSessionState(prevState, nextState)) {
      this.state = prevState;
      return;
    }
    this.state = nextState;

    // Log transition for debugging
    this.deps.logger.debug("State transition", {
      type: transition.type,
      prevMode: prevState.mode,
      nextMode: this.state.mode,
      hasTitle: !!this.state.currentTitle,
      searchResults: this.state.searchResults.length,
    });

    // Notify listeners
    this.listeners.forEach((listener) => {
      try {
        listener(this.state, transition, prevState);
      } catch (e) {
        this.deps.logger.error("State listener failed", { error: String(e) });
      }
    });
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
