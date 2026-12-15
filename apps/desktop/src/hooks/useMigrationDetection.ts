// Looks for the agent setups Ryu can import (Claude Code, Codex, Cursor,
// OpenClaw, Hermes) on the node as soon as a migration surface shows, so
// nobody has to ask for a scan. Shared by the onboarding migration step and
// the Import agent setup dialog; the scans themselves are Core's
// (`detectMigrationSources` → `/api/import/scan`).

import { useCallback, useEffect, useRef, useState } from "react";
import { detectMigrationSources } from "@/src/lib/agent-migration.ts";
import type { ApiTarget } from "@/src/lib/api/client.ts";
import type { ScanResult } from "@/src/lib/api/import.ts";

/**
 * `idle` while the surface is closed, `detecting` while Core scans, `done`
 * once every known home was tried (`scans` may be empty), and `failed` when
 * the node could not be read at all.
 */
export type MigrationDetectionStatus = "idle" | "detecting" | "done" | "failed";

export interface MigrationDetection {
	/** Scans again after a failure, or to pick up a setup made meanwhile. */
	retry: () => void;
	/** One scan per source that has something to import. */
	scans: readonly ScanResult[];
	status: MigrationDetectionStatus;
}

const NO_SCANS: readonly ScanResult[] = [];

/**
 * Detects on mount, and again whenever `enabled` turns on or the node
 * changes. A failure stays apart from "nothing found": a node that could not
 * be read must never say there is nothing to import.
 */
export function useMigrationDetection(
	target: ApiTarget,
	enabled = true
): MigrationDetection {
	const [status, setStatus] = useState<MigrationDetectionStatus>(
		enabled ? "detecting" : "idle"
	);
	const [scans, setScans] = useState<readonly ScanResult[]>(NO_SCANS);
	const [attempt, setAttempt] = useState(0);
	// Callers rebuild their target object on every render; detection should
	// run once per node, not once per render.
	const targetRef = useRef(target);
	targetRef.current = target;
	const nodeKey = `${target.url}|${target.token ?? ""}|${target.userJwt ?? ""}`;

	useEffect(() => {
		if (!enabled) {
			setStatus("idle");
			return;
		}
		let cancelled = false;
		setStatus("detecting");
		setScans(NO_SCANS);
		detectMigrationSources(targetRef.current).then(
			(found) => {
				if (!cancelled) {
					setScans(found);
					setStatus("done");
				}
			},
			() => {
				if (!cancelled) {
					setStatus("failed");
				}
			}
		);
		return () => {
			cancelled = true;
		};
	}, [enabled, nodeKey, attempt]);

	const retry = useCallback(() => setAttempt((count) => count + 1), []);
	return { retry, scans, status };
}
