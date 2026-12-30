// SPDX-License-Identifier: Apache-2.0

package storage

import (
	"context"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
)

// GuardedMoveCondition binds a same-parent file rename to the reviewed
// source identity and strong representation validator. It never permits
// replacement of a destination.
type GuardedMoveCondition struct {
	SourceID string
	IfMatch  string
	SHA256   string
}

// GuardedMoveReceipt describes the committed source under its new name.
type GuardedMoveReceipt struct {
	SourceID string
	ETag     string
	SHA256   string
}

// GuardedFileMover is opt-in. Implementations MUST enforce authorization,
// source path/identity/revision/content digest and destination absence at the mutation
// boundary with all writers in the same coordination domain. Do not
// implement for externally writable namespaces or fall back to Move.
// Errors after mutation are uncertain and must not be retried blindly.
type GuardedFileMover interface {
	GuardedFileMove(context.Context, *provider.Reference, *provider.Reference, GuardedMoveCondition) (GuardedMoveReceipt, error)
}
