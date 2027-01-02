// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"regexp"
	"strings"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"google.golang.org/protobuf/proto"
)

const guardedCandidateMaxBytes = 8 << 20

var candidateDigest = regexp.MustCompile("^[a-f0-9]{64}$")
var candidateTag = regexp.MustCompile("^\"[A-Za-z0-9._:-]{1,160}\"$")
var candidateName = regexp.MustCompile("^[A-Za-z0-9_.@+ -]{1,255}$")
var candidateReserved = regexp.MustCompile("(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\\.)")
var candidateChunk = regexp.MustCompile("-chunking-\\w+-[0-9]+-[0-9]+$")

// guardedMoveDomain is a private, unregistered development boundary. It is
// valid ONLY where every writer cooperates with this gate (currently the
// isolated fixture). It is not a cross-process or external-writer lock.
// Do not implement storage.GuardedFileMover or register a route until the
// complete writer-domain coverage and admission requirements are verified.
type guardedMoveDomain struct {
	fs   *Decomposedfs
	gate chan struct{}
}

func newGuardedMoveDomain(fs *Decomposedfs) *guardedMoveDomain {
	return &guardedMoveDomain{fs: fs, gate: make(chan struct{}, 1)}
}

func (d *guardedMoveDomain) run(ctx context.Context, fn func() error) error {
	if d == nil || d.fs == nil || d.gate == nil || d.fs.o.AsyncFileUploads {
		return errtypes.NotSupported("guarded mutation domain unavailable")
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case d.gate <- struct{}{}:
	}
	defer func() { <-d.gate }()
	if err := ctx.Err(); err != nil {
		return err
	}
	return fn()
}

func validCandidateName(path string) bool {
	if !strings.HasPrefix(path, "./") {
		return false
	}
	n := strings.TrimPrefix(path, "./")
	return candidateName.MatchString(n) && n != "." && n != ".." &&
		strings.TrimSpace(n) == n && !strings.HasSuffix(n, ".") &&
		!candidateReserved.MatchString(n) && !candidateChunk.MatchString(n)
}

func validCandidateCondition(src, dst *provider.Reference, c storage.GuardedMoveCondition) bool {
	return src != nil && dst != nil && src.ResourceId != nil && dst.ResourceId != nil &&
		src.ResourceId.SpaceId != "" && src.ResourceId.OpaqueId != "" &&
		proto.Equal(src.ResourceId, dst.ResourceId) && validCandidateName(src.Path) &&
		validCandidateName(dst.Path) && !strings.EqualFold(src.Path, dst.Path) &&
		c.SourceID != "" && c.SourceID != src.ResourceId.OpaqueId &&
		c.SourceID != src.ResourceId.SpaceId && candidateTag.MatchString(c.IfMatch) &&
		candidateDigest.MatchString(c.SHA256)
}

// readReviewedFile checks current authorization and bytes without entering the
// Download recovery path. Caller must hold the complete mutation domain.
func (d *guardedMoveDomain) readReviewedFile(ctx context.Context, ref *provider.Reference, c storage.GuardedMoveCondition, checkTag bool) (storage.GuardedMoveReceipt, error) {
	var empty storage.GuardedMoveReceipt
	n, err := d.fs.lu.NodeFromResource(ctx, ref)
	if err != nil {
		return empty, err
	}
	if !n.Exists {
		return empty, errtypes.NotFound("guarded source unavailable")
	}
	rp, err := d.fs.p.AssemblePermissions(ctx, n)
	if err != nil {
		return empty, err
	}
	if !rp.Stat || !rp.InitiateFileDownload || !rp.Move {
		return empty, errtypes.PermissionDenied("guarded source unavailable")
	}
	if n.ID != c.SourceID || n.ParentID != ref.ResourceId.OpaqueId || n.SpaceID != ref.ResourceId.SpaceId {
		return empty, errtypes.Aborted("guarded source identity differs")
	}
	if n.IsDir(ctx) || n.IsProcessing(ctx) {
		return empty, errtypes.NotSupported("guarded source not a committed file")
	}
	if err := n.CheckLock(ctx); err != nil {
		return empty, err
	}
	md, err := n.AsResourceInfo(ctx, rp, nil, []string{"size", "etag"}, true)
	if err != nil {
		return empty, err
	}
	if md.GetType() != provider.ResourceType_RESOURCE_TYPE_FILE || md.GetSize() > guardedCandidateMaxBytes ||
		!candidateTag.MatchString(md.GetEtag()) || (checkTag && md.GetEtag() != c.IfMatch) {
		return empty, errtypes.Aborted("guarded source revision differs")
	}
	reader, err := d.fs.tp.ReadBlob(n)
	if err != nil {
		return empty, err
	}
	hash := sha256.New()
	count, readErr := io.Copy(hash, io.LimitReader(reader, guardedCandidateMaxBytes+1))
	closeErr := reader.Close()
	if readErr != nil {
		return empty, readErr
	}
	if closeErr != nil {
		return empty, closeErr
	}
	digest := hex.EncodeToString(hash.Sum(nil))
	if count < 0 || count > guardedCandidateMaxBytes || uint64(count) != md.GetSize() || digest != c.SHA256 {
		return empty, errtypes.Aborted("guarded source content differs")
	}
	return storage.GuardedMoveReceipt{SourceID: n.ID, ETag: md.GetEtag(), SHA256: digest}, nil
}

// moveReviewed is deliberately not the runtime GuardedFileMove interface.
// It verifies exact source bytes under the fixture's cooperative writer
// domain, calls the normal permission/lock checks with strict no-replace
// rename, and returns only after destination readback. After a mutation,
// failures are uncertain; do not roll back or repeat blindly.
func (d *guardedMoveDomain) moveReviewed(ctx context.Context, src, dst *provider.Reference, c storage.GuardedMoveCondition) (storage.GuardedMoveReceipt, error) {
	var result storage.GuardedMoveReceipt
	if !validCandidateCondition(src, dst, c) {
		return result, errtypes.BadRequest("invalid guarded rename")
	}
	err := d.run(ctx, func() error {
		if _, err := d.readReviewedFile(ctx, src, c, true); err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if _, err := d.fs.moveWithCondition(ctx, src, dst, &c); err != nil {
			return err
		}
		uncertain := errtypes.InternalError("guarded rename outcome uncertain")
		old, err := d.fs.lu.NodeFromResource(ctx, src)
		if err != nil {
			if _, ok := err.(errtypes.IsNotFound); !ok {
				return uncertain
			}
		} else if old.Exists {
			return uncertain
		}
		actual, err := d.readReviewedFile(ctx, dst, c, false)
		if err != nil {
			return uncertain
		}
		result = actual
		return nil
	})
	return result, err
}
