// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"context"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/gofrs/flock"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"github.com/rs/zerolog"
)

func recoveryHash(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }

func TestExclusiveRecoveryAdmissionAndFinish(t *testing.T) {
	ctx, f, space, permissions := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	c := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: "recovery.txt"}
	expiry := time.Now().Add(time.Minute * 10).Truncate(time.Second)
	deadline := fmt.Sprint(expiry.Unix())
	ids, e := c.InitiateRecoverableUpload(ctx, dest, 6, recoveryHash("abcdef"), deadline)
	if e != nil {
		t.Fatal(e)
	}
	id := ids["tus"]
	req := upload.RecoveryRequest{SessionID: id, Destination: dest, Size: 6, SourceSHA256: recoveryHash("abcdef"), Offset: 0, PrefixSHA256: recoveryHash("")}
	session, e := store.Get(ctx, id)
	if e != nil {
		t.Fatal(e)
	}
	node := session.NodeID()
	check := func(want int64) {
		t.Helper()
		got, e := c.InspectExclusiveRecovery(ctx, req)
		if e != nil || got.SessionID != id || got.Offset != want || got.Size != 6 || got.Resource.GetOpaqueId() != node || got.PrefixSHA256 != req.PrefixSHA256 || !got.Expires.Equal(expiry) {
			t.Fatalf("invalid observation %+v %v", got, e)
		}
	}
	check(0)
	up, e := c.GetUpload(ctx, id)
	if e != nil {
		t.Fatal(e)
	}
	if n, e := up.WriteChunk(ctx, 0, strings.NewReader("abc")); e != nil || n != 3 {
		t.Fatal("stage first chunk", e)
	}
	c = upload.NewCoordinator(f, upload.NewFileStore(dir, upload.TokenOptions{}, &log), "", nil)
	req.Offset = 3
	req.PrefixSHA256 = recoveryHash("abc")
	check(3)
	deny := func(ctx context.Context, r upload.RecoveryRequest) {
		t.Helper()
		got, e := c.InspectExclusiveRecovery(ctx, r)
		if e == nil || got.SessionID != "" || got.Resource != nil || got.PrefixSHA256 != "" {
			t.Fatalf("unauthorized observation %+v %v", got, e)
		}
	}
	deny(context.Background(), req)
	actor, _ := ctxpkg.ContextGetUser(ctx)
	for _, uid := range []*user.UserId{
		{OpaqueId: "other", Type: actor.Id.Type, Idp: actor.Id.Idp},
		{OpaqueId: actor.Id.OpaqueId, Type: actor.Id.Type, Idp: "other-idp"},
		{OpaqueId: actor.Id.OpaqueId, Type: actor.Id.Type, Idp: actor.Id.Idp, TenantId: "other-tenant"},
		{OpaqueId: actor.Id.OpaqueId, Type: user.UserType_USER_TYPE_SERVICE, Idp: actor.Id.Idp},
	} {
		deny(ctxpkg.ContextSetUser(ctx, &user.User{Id: uid}), req)
	}
	for _, mutate := range []func(*upload.RecoveryRequest){
		func(r *upload.RecoveryRequest) { r.SessionID = "../outside" },
		func(r *upload.RecoveryRequest) { r.Offset = 2 },
		func(r *upload.RecoveryRequest) { r.Offset = 6 },
		func(r *upload.RecoveryRequest) { r.Size = 7 },
		func(r *upload.RecoveryRequest) { r.SourceSHA256 = recoveryHash("different") },
		func(r *upload.RecoveryRequest) { r.PrefixSHA256 = recoveryHash("bad") },
		func(r *upload.RecoveryRequest) {
			r.Destination = &provider.Reference{ResourceId: dest.ResourceId, Path: "other.txt"}
		},
		func(r *upload.RecoveryRequest) {
			r.Destination = &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "other", SpaceId: space, OpaqueId: space}, Path: dest.Path}
		},
		func(r *upload.RecoveryRequest) {
			r.Destination = &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: "other-parent"}, Path: dest.Path}
		},
	} {
		bad := req
		mutate(&bad)
		deny(ctx, bad)
	}
	permissions.denied.Store(true)
	deny(ctx, req)
	permissions.denied.Store(false)
	lock := flock.New(session.BinPath(), flock.SetFlag(os.O_RDWR))
	if e = lock.Lock(); e != nil {
		t.Fatal(e)
	}
	deny(ctx, req)
	if e = lock.Unlock(); e != nil {
		t.Fatal(e)
	}
	session, e = store.Get(ctx, id)
	if e != nil {
		t.Fatal(e)
	}
	// Pre-tenant-binding recoverable metadata must not silently inherit
	// a tenant from the current actor.
	info, e := session.GetInfo(ctx)
	if e != nil {
		t.Fatal(e)
	}
	savedTenant, present := info.Storage["UserTenantId"]
	if !present {
		t.Fatal("tenant binding was not persisted")
	}
	delete(info.Storage, "UserTenantId")
	if e = session.Persist(ctx); e != nil {
		t.Fatal(e)
	}
	deny(ctx, req)
	info.Storage["UserTenantId"] = savedTenant
	if e = session.Persist(ctx); e != nil {
		t.Fatal(e)
	}
	session.SetMetadata("expires", "1")
	if e = session.Persist(ctx); e != nil {
		t.Fatal(e)
	}
	deny(ctx, req)
	session.SetMetadata("expires", deadline)
	if e = session.Persist(ctx); e != nil {
		t.Fatal(e)
	}
	session.SetStatus(upload.SessionStatusProcessing, "fixture")
	if e = session.Persist(ctx); e != nil {
		t.Fatal(e)
	}
	deny(ctx, req)
	session.SetStatus(upload.SessionStatusUploading, "")
	if e = session.Persist(ctx); e != nil {
		t.Fatal(e)
	}
	if raw, e := os.ReadFile(session.BinPath()); e != nil || string(raw) != "abc" {
		t.Fatal("inspection changed staging", e)
	}
	if _, e := f.GetMD(ctx, dest, nil, nil); e == nil {
		t.Fatal("premature publication")
	} else if _, ok := e.(errtypes.IsNotFound); !ok {
		t.Fatal(e)
	}
	check(3)
	up, e = c.GetUpload(ctx, id)
	if e != nil {
		t.Fatal(e)
	}
	if n, e := up.WriteChunk(ctx, 3, strings.NewReader("def")); e != nil || n != 3 {
		t.Fatal("stage final", e)
	}
	deny(ctx, req)
	if e = up.FinishUpload(ctx); e != nil {
		t.Fatal(e)
	}
	got, digest := readExclusiveFixture(t, ctx, f, space, dest.Path)
	if got != node || digest != sha256.Sum256([]byte("abcdef")) {
		t.Fatal("publication mismatch")
	}
	deny(ctx, req)
}

func TestRecoverableUploadFullDigestAndLegacyRefusal(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	c := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: "wrong.txt"}
	deadline := fmt.Sprint(time.Now().Add(time.Minute).Unix())
	for _, bad := range []struct {
		size          int64
		hash, expires string
	}{{0, recoveryHash(""), deadline}, {3, "bad", deadline}, {3, recoveryHash("abc"), ""}, {3, recoveryHash("abc"), "1"}, {3, recoveryHash("abc"), fmt.Sprint(time.Now().Add(25 * time.Hour).Unix())}} {
		if ids, e := c.InitiateRecoverableUpload(ctx, dest, bad.size, bad.hash, bad.expires); e == nil || ids != nil {
			t.Fatal("invalid initiation accepted")
		}
	}
	if files, e := os.ReadDir(dir); e != nil || len(files) != 0 {
		t.Fatal("invalid initiation created files")
	}
	ids, e := c.InitiateRecoverableUpload(ctx, dest, 3, recoveryHash("abc"), deadline)
	if e != nil {
		t.Fatal(e)
	}
	up, e := c.GetUpload(ctx, ids["tus"])
	if e != nil {
		t.Fatal(e)
	}
	if n, e := up.WriteChunk(ctx, 0, strings.NewReader("bad")); e != nil || n != 3 {
		t.Fatal("fixture stage", e)
	}
	if e = up.FinishUpload(ctx); e == nil {
		t.Fatal("bad SHA256 published")
	}
	if _, e = f.GetMD(ctx, dest, nil, nil); e == nil {
		t.Fatal("bad digest created destination")
	}
	legacy, e := c.InitiateUpload(ctx, dest, 3, map[string]string{"if-none-match": "*", "providerID": "fixture", "expires": deadline})
	if e != nil {
		t.Fatal(e)
	}
	req := upload.RecoveryRequest{SessionID: legacy["tus"], Destination: dest, Size: 3, SourceSHA256: recoveryHash("abc"), PrefixSHA256: recoveryHash("")}
	if got, e := c.InspectExclusiveRecovery(ctx, req); e == nil || got.SessionID != "" {
		t.Fatal("legacy session recovered")
	}
	// Corrupt metadata ID must not redirect the FileStore to a different binary.
	legacyInfo := filepath.Join(dir, legacy["tus"]+".info")
	raw, e := os.ReadFile(legacyInfo)
	if e != nil {
		t.Fatal(e)
	}
	raw = []byte(strings.ReplaceAll(string(raw), legacy["tus"], "../outside"))
	if e = os.WriteFile(legacyInfo, raw, 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = store.Get(ctx, legacy["tus"]); e == nil {
		t.Fatal("mismatched persisted ID accepted")
	}
}

func TestExclusiveRecoveryRefusesCompetingDestination(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	log := zerolog.Nop()
	store := upload.NewFileStore(t.TempDir(), upload.TokenOptions{}, &log)
	c := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: "competing.txt"}
	ids, e := c.InitiateRecoverableUpload(ctx, dest, 6, recoveryHash("abcdef"), fmt.Sprint(time.Now().Add(time.Minute).Unix()))
	if e != nil {
		t.Fatal(e)
	}
	up, e := c.GetUpload(ctx, ids["tus"])
	if e != nil {
		t.Fatal(e)
	}
	if n, e := up.WriteChunk(ctx, 0, strings.NewReader("abc")); e != nil || n != 3 {
		t.Fatal(e)
	}
	req := upload.RecoveryRequest{SessionID: ids["tus"], Destination: dest, Size: 6, SourceSHA256: recoveryHash("abcdef"), Offset: 3, PrefixSHA256: recoveryHash("abc")}
	if _, e = c.InspectExclusiveRecovery(ctx, req); e != nil {
		t.Fatal(e)
	}
	// Publish an independent winner using the normal exclusive storage path.
	winner, e := c.InitiateUpload(ctx, dest, 6, map[string]string{"if-none-match": "*", "providerID": "fixture"})
	if e != nil {
		t.Fatal(e)
	}
	other, e := c.GetUpload(ctx, winner["tus"])
	if e != nil {
		t.Fatal(e)
	}
	if n, e := other.WriteChunk(ctx, 0, strings.NewReader("winner")); e != nil || n != 6 {
		t.Fatal(e)
	}
	if e = other.FinishUpload(ctx); e != nil {
		t.Fatal(e)
	}
	if got, e := c.InspectExclusiveRecovery(ctx, req); e == nil || got.Resource != nil {
		t.Fatal("competing destination recovered")
	}
	_, digest := readExclusiveFixture(t, ctx, f, space, dest.Path)
	if digest != sha256.Sum256([]byte("winner")) {
		t.Fatal("winner changed")
	}
	session, e := store.Get(ctx, ids["tus"])
	if e != nil {
		t.Fatal(e)
	}
	if data, e := os.ReadFile(session.BinPath()); e != nil || string(data) != "abc" {
		t.Fatal("staging changed", e)
	}
}
