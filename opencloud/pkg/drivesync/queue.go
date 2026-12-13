// SPDX-License-Identifier: Apache-2.0
package drivesync

import "errors"

var ErrQueue = errors.New("operation queue unavailable, stale, or requires review")

const MaxQueuedOperations = 128
const MaxDevelopmentDownloadBytes int64 = 32 << 20
const MaxDevelopmentUploadBytes int64 = 32 << 20

var ErrTransfer = errors.New("development download not confirmed; inspect the journal and reconcile the destination")

// A receipt records a verified publication at the time of the attempt.
// It is not proof that the file still exists or an authorization for another write.
type DownloadReceipt struct {
	LocalRootIdentity string `json:"local_root_identity"`
	LocalFileIdentity string `json:"local_file_identity"`
	SHA256            string `json:"sha256"`
	Bytes             int64  `json:"bytes"`
}

var ErrUpload = errors.New("development upload not confirmed; inspect the journal and reconcile the destination")

type UploadReceipt struct {
	LocalRootIdentity string `json:"local_root_identity"`
	LocalFileIdentity string `json:"local_file_identity"`
	RemoteID          string `json:"remote_id"`
	RemoteETag        string `json:"remote_etag"`
	SHA256            string `json:"sha256"`
	Bytes             int64  `json:"bytes"`
}

type Operation struct {
	ID                int              `json:"id"`
	Path              string           `json:"path"`
	Action            string           `json:"action"`
	SHA256            string           `json:"sha256"`
	Size              int64            `json:"size"`
	RemoteID          string           `json:"remote_id,omitempty"`
	RemoteETag        string           `json:"remote_etag,omitempty"`
	DestinationAbsent bool             `json:"destination_absent"`
	State             string           `json:"state"`
	Observation       string           `json:"observation,omitempty"`
	Receipt           *DownloadReceipt `json:"receipt,omitempty"`
	UploadReceipt     *UploadReceipt   `json:"upload_receipt,omitempty"`
}
type OperationQueue struct {
	Schema        int         `json:"schema"`
	Mode          string      `json:"mode"`
	ProfileSHA256 string      `json:"profile_sha256"`
	Generation    int         `json:"generation"`
	PlanSHA256    string      `json:"plan_sha256"`
	Operations    []Operation `json:"operations"`
}
