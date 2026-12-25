// SPDX-License-Identifier: Apache-2.0
package drivesync

import "errors"

var ErrResume = errors.New("resumable download unavailable or incomplete; inspect private progress and queue state")

const rangeChunk = 1 << 20

// DownloadProgress exposes counts, not credentials or partial content.
type DownloadProgress struct {
	Operation int   `json:"operation"`
	Bytes     int64 `json:"bytes"`
	Total     int64 `json:"total"`
	Chunks    int   `json:"chunks"`
}
