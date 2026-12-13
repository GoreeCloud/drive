// SPDX-License-Identifier: Apache-2.0
package drivesync

import "errors"

var ErrQueue = errors.New("operation queue unavailable, stale, or requires review")

const MaxQueuedOperations = 128

type Operation struct {
	ID                int    `json:"id"`
	Path              string `json:"path"`
	Action            string `json:"action"`
	SHA256            string `json:"sha256"`
	Size              int64  `json:"size"`
	RemoteID          string `json:"remote_id,omitempty"`
	RemoteETag        string `json:"remote_etag,omitempty"`
	DestinationAbsent bool   `json:"destination_absent"`
	State             string `json:"state"`
	Observation       string `json:"observation,omitempty"`
}
type OperationQueue struct {
	Schema        int         `json:"schema"`
	Mode          string      `json:"mode"`
	ProfileSHA256 string      `json:"profile_sha256"`
	Generation    int         `json:"generation"`
	PlanSHA256    string      `json:"plan_sha256"`
	Operations    []Operation `json:"operations"`
}
