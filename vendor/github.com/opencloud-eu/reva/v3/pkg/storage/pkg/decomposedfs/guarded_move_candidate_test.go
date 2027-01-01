// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"testing"
	"time"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/google/uuid"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
)

func candidateRefs(space, src, dst string) (*provider.Reference, *provider.Reference) {
	return &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: "./" + src},
		&provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: "./" + dst}
}

func candidateWrite(t *testing.T, ctx context.Context, f storage.FS, space, id, name string, body []byte, mtime time.Time, existing bool) {
	t.Helper()
	info := storage.UploadInfo{NodeExisted: existing, ParentID: space, Name: name, Size: int64(len(body)), MTime: mtime,
		Source: &storage.UploadSource{Body: io.NopCloser(bytes.NewReader(body)), Length: int64(len(body))}}
	if !existing {
		info.IfNoneMatch = "*"
	}
	r, err := f.PrepareUpload(ctx, &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: id}}, uuid.NewString(), info)
	if err != nil || r == nil || !r.Committed {
		t.Fatalf("write: %v", err)
	}
}
func candidateCondition(t *testing.T, ctx context.Context, f storage.FS, ref *provider.Reference, id string, body []byte) storage.GuardedMoveCondition {
	t.Helper()
	md, err := f.GetMD(ctx, ref, nil, []string{"etag"})
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256(body)
	return storage.GuardedMoveCondition{SourceID: id, IfMatch: md.GetEtag(), SHA256: hex.EncodeToString(hash[:])}
}
func TestReviewedMoveCandidateRealStorage(t *testing.T) {
	ctx, f, space, p := exclusiveFixture(t)
	p.moveAllowed.Store(true)
	fs := f.(*Decomposedfs)
	if _, ok := f.(storage.GuardedFileMover); ok {
		t.Fatal("unqualified driver exposed")
	}
	domain := newGuardedMoveDomain(fs)
	src, dst := candidateRefs(space, "old", "new")
	id := uuid.NewString()
	body := []byte("reviewed")
	mtime := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	candidateWrite(t, ctx, f, space, id, "old", body, mtime, false)
	c := candidateCondition(t, ctx, f, src, id, body)
	bad := c
	bad.SourceID = uuid.NewString()
	if _, err := domain.moveReviewed(ctx, src, dst, bad); err == nil {
		t.Fatal("wrong ID accepted")
	}
	p.moveAllowed.Store(false)
	if _, err := domain.moveReviewed(ctx, src, dst, c); err == nil {
		t.Fatal("denied move accepted")
	}
	p.moveAllowed.Store(true)
	p.downloadDenied.Store(true)
	if _, err := domain.moveReviewed(ctx, src, dst, c); err == nil {
		t.Fatal("denied source read accepted")
	}
	p.downloadDenied.Store(false)
	other := uuid.NewString()
	candidateWrite(t, ctx, f, space, other, "new", []byte("collision"), mtime, false)
	if _, err := domain.moveReviewed(ctx, src, dst, c); err == nil {
		t.Fatal("destination collision accepted")
	}
	got, h := readExclusiveFixture(t, ctx, f, space, "new")
	if got != other || h != sha256.Sum256([]byte("collision")) {
		t.Fatal("destination changed")
	}
	_, dst = candidateRefs(space, "old", "fresh")
	receipt, err := domain.moveReviewed(ctx, src, dst, c)
	if err != nil {
		t.Fatal(err)
	}
	if receipt.SourceID != id || receipt.SHA256 != c.SHA256 {
		t.Fatal("bad receipt")
	}
	got, h = readExclusiveFixture(t, ctx, f, space, "fresh")
	if got != id || h != sha256.Sum256(body) {
		t.Fatal("moved bytes or identity changed")
	}
	if _, err := f.GetMD(ctx, src, nil, []string{"etag"}); err == nil {
		t.Fatal("old name still present")
	}
}
func TestReviewedMoveCandidateSerializesCooperatingWriter(t *testing.T) {
	ctx, f, space, p := exclusiveFixture(t)
	p.moveAllowed.Store(true)
	domain := newGuardedMoveDomain(f.(*Decomposedfs))
	src, dst := candidateRefs(space, "old", "new")
	id := uuid.NewString()
	before, after := []byte("original"), []byte("modified")
	mtime := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	candidateWrite(t, ctx, f, space, id, "old", before, mtime, false)
	c := candidateCondition(t, ctx, f, src, id, before)
	entered, release := make(chan struct{}), make(chan struct{})
	writerDone, moveDone := make(chan error, 1), make(chan error, 1)
	go func() {
		writerDone <- domain.run(ctx, func() error {
			close(entered)
			<-release
			info := storage.UploadInfo{NodeExisted: true, ParentID: space, Name: "old", Size: int64(len(after)), MTime: mtime,
				Source: &storage.UploadSource{Body: io.NopCloser(bytes.NewReader(after)), Length: int64(len(after))}}
			r, err := f.PrepareUpload(ctx, &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: id}}, uuid.NewString(), info)
			if err != nil {
				return err
			}
			if r == nil || !r.Committed {
				return errtypes.InternalError("writer not committed")
			}
			return nil
		})
	}()
	<-entered
	// Cancellation while the writer holds the domain must not enter it.
	cancelled, stop := context.WithCancel(ctx)
	stop()
	if _, err := domain.moveReviewed(cancelled, src, dst, c); err == nil {
		t.Fatal("cancelled operation accepted")
	}
	go func() { _, err := domain.moveReviewed(ctx, src, dst, c); moveDone <- err }()
	close(release)
	if err := <-writerDone; err != nil {
		t.Fatal(err)
	}
	if err := <-moveDone; err == nil {
		t.Fatal("stale reviewed bytes moved")
	} else if _, ok := err.(errtypes.IsAborted); !ok {
		t.Fatalf("expected stale precondition, got %v", err)
	}
	got, h := readExclusiveFixture(t, ctx, f, space, "old")
	if got != id || h != sha256.Sum256(after) {
		t.Fatal("cooperating writer lost")
	}
	if _, err := f.GetMD(ctx, dst, nil, []string{"etag"}); err == nil {
		t.Fatal("unexpected target")
	}
}

func TestReviewedMoveCandidateRefusesUnqualifiedDomainsAndNames(t *testing.T) {
	ctx, f, space, p := exclusiveFixture(t)
	p.moveAllowed.Store(true)
	fs := f.(*Decomposedfs)
	domain := newGuardedMoveDomain(fs)
	src, dst := candidateRefs(space, "old", "new")
	id := uuid.NewString()
	body := []byte("reviewed")
	now := time.Now()
	candidateWrite(t, ctx, f, space, id, "old", body, now, false)
	c := candidateCondition(t, ctx, f, src, id, body)
	for _, bad := range []string{"../escape", "./nested/file", "./OLD", "./CON", "./bad.", "./x-chunking-a-1-1", "./ leading", "./x\\y"} {
		_, ref := candidateRefs(space, "old", "new")
		ref.Path = bad
		if _, err := domain.moveReviewed(ctx, src, ref, c); err == nil {
			t.Fatalf("accepted path %q", bad)
		}
	}
	stale := c
	stale.IfMatch = "\"different\""
	if _, err := domain.moveReviewed(ctx, src, dst, stale); err == nil {
		t.Fatal("stale tag accepted")
	}
	var absent *guardedMoveDomain
	if _, err := absent.moveReviewed(ctx, src, dst, c); err == nil {
		t.Fatal("absent domain accepted")
	}
	fs.o.AsyncFileUploads = true
	if _, err := domain.moveReviewed(ctx, src, dst, c); err == nil {
		t.Fatal("async writer domain accepted")
	}
	fs.o.AsyncFileUploads = false
	got, digest := readExclusiveFixture(t, ctx, f, space, "old")
	if got != id || digest != sha256.Sum256(body) {
		t.Fatal("source changed after refusal")
	}
	if _, err := f.GetMD(ctx, dst, nil, []string{"etag"}); err == nil {
		t.Fatal("unexpected target")
	}
}
