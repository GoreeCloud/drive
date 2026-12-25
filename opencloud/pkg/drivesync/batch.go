// SPDX-License-Identifier: Apache-2.0
package drivesync

import (
	"encoding/json"
	"errors"
)

const MaxCompletedBatches = 4

var ErrBatch = errors.New("batch cannot advance; verified scope or history is incomplete")

// CompletedBatch is a private historical record, not current authorization.
type CompletedBatch struct {
	Cycle          int             `json:"cycle"`
	ProfileSHA256  string          `json:"profile_sha256"`
	BaselineBefore json.RawMessage `json:"baseline_before"`
	BaselineAfter  json.RawMessage `json:"baseline_after"`
	Plans          []JournalPlan   `json:"plans"`
	Queue          OperationQueue  `json:"queue"`
}
type BatchSummary struct {
	Cycle                int    `json:"cycle"`
	BaselineBeforeSHA256 string `json:"baseline_before_sha256"`
	BaselineAfterSHA256  string `json:"baseline_after_sha256"`
	PlanCount            int    `json:"plan_count"`
	VerifiedOperations   int    `json:"verified_operations"`
	ArchiveSHA256        string `json:"archive_sha256"`
}
