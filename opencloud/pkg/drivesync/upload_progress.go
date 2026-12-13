// SPDX-License-Identifier: Apache-2.0
package drivesync

// UploadProgress contains only non-secret transfer evidence. A capability
// fingerprint is not a recoverable credential or proof of server admission.
type UploadProgress struct {
	Operation        int    `json:"operation"`
	Binding          string `json:"binding,omitempty"`
	Total            int64  `json:"total"`
	Acknowledged     int64  `json:"acknowledged"`
	PendingEnd       int64  `json:"pending_end"`
	SourceIdentity   string `json:"source_identity,omitempty"`
	CapabilitySHA256 string `json:"capability_sha256,omitempty"`
	RemoteID         string `json:"remote_id,omitempty"`
	Phase            string `json:"phase,omitempty"`
}
