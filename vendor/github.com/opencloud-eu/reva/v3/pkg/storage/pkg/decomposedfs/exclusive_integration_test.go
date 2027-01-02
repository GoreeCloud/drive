// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"io"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	cs3permissions "github.com/cs3org/go-cs3apis/cs3/permissions/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/google/uuid"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/todo/pool"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"github.com/opencloud-eu/reva/v3/pkg/storage/fs/decomposed/blobstore"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/aspects"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/lookup"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/metadata"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/node"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/options"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/permissions"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/timemanager"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/tree"
	"github.com/opencloud-eu/reva/v3/pkg/store"
	"github.com/rs/zerolog"
	"google.golang.org/grpc"
)

// Only the test permission decisions are synthetic. Metadata, node locks,
// quota checks, symlink publication and blobs use the real local driver.
type fixtureItemPermissions struct{ denied, downloadDenied, moveAllowed atomic.Bool }

func (p *fixtureItemPermissions) AssemblePermissions(context.Context, *node.Node) (*provider.ResourcePermissions, error) {
	return &provider.ResourcePermissions{Stat: true, GetPath: true, ListContainer: true, InitiateFileDownload: !p.downloadDenied.Load(), InitiateFileUpload: !p.denied.Load(), Move: p.moveAllowed.Load()}, nil
}
func (p *fixtureItemPermissions) AssembleTrashPermissions(ctx context.Context, n *node.Node) (*provider.ResourcePermissions, error) {
	return p.AssemblePermissions(ctx, n)
}

type fixturePermissionClient struct {
	cs3permissions.PermissionsAPIClient
}

func (fixturePermissionClient) CheckPermission(context.Context, *cs3permissions.CheckPermissionRequest, ...grpc.CallOption) (*cs3permissions.CheckPermissionResponse, error) {
	return &cs3permissions.CheckPermissionResponse{Status: &rpc.Status{Code: rpc.Code_CODE_OK}}, nil
}

type fixturePermissionSelector struct{}

func (fixturePermissionSelector) Next(...pool.Option) (cs3permissions.PermissionsAPIClient, error) {
	return fixturePermissionClient{}, nil
}

func exclusiveFixture(t *testing.T, quota ...uint64) (context.Context, storage.FS, string, *fixtureItemPermissions) {
	t.Helper()
	o, err := options.New(map[string]interface{}{"root": t.TempDir(), "permissionssvc_tls_mode": "off", "revisions_cleanup_async": false})
	if err != nil {
		t.Fatal(err)
	}
	bs, err := blobstore.New(o.Root)
	if err != nil {
		t.Fatal(err)
	}
	lu := lookup.New(metadata.NewMessagePackBackend(o.FileMetadataCache), o, &timemanager.Manager{})
	item := &fixtureItemPermissions{}
	p := permissions.NewPermissions(item, fixturePermissionSelector{})
	log := zerolog.Nop()
	tp := tree.New(lu, bs, o, p, store.Create(store.Store(store.TypeNoop)), &log)
	f, err := New(o, aspects.Aspects{Lookup: lu, Tree: tp, Permissions: p, Trashbin: &DecomposedfsTrashbin{}, SeparateBlobs: true}, &log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := f.Shutdown(context.Background()); err != nil {
			t.Error(err)
		}
	})
	u := &user.User{Id: &user.UserId{OpaqueId: uuid.NewString(), Type: user.UserType_USER_TYPE_PRIMARY}, Username: "fixture"}
	ctx := ctxpkg.ContextSetUser(context.Background(), u)
	req := &provider.CreateStorageSpaceRequest{Type: "personal", Name: "Fixture", Owner: u}
	if len(quota) > 0 {
		req.Quota = &provider.Quota{QuotaMaxBytes: quota[0]}
	}
	created, err := f.CreateStorageSpace(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	if created.GetStorageSpace() == nil {
		t.Fatal("missing fixture space")
	}
	return ctx, f, u.Id.OpaqueId, item
}

func exclusivePrepare(ctx context.Context, f storage.FS, space, id, session, name string, data []byte) (*storage.PrepareUploadResult, error) {
	ref := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: id}}
	return f.PrepareUpload(ctx, ref, session, storage.UploadInfo{
		IfNoneMatch: "*", ParentID: space, Name: name, Size: int64(len(data)), MTime: time.Now(),
		Source: &storage.UploadSource{Body: io.NopCloser(bytes.NewReader(data)), Length: int64(len(data))},
	})
}
func readExclusiveFixture(t *testing.T, ctx context.Context, f storage.FS, space, name string) (string, [32]byte) {
	t.Helper()
	ref := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: name}
	md, r, err := f.Download(ctx, ref, func(*provider.ResourceInfo) bool { return true })
	if err != nil {
		t.Fatal(err)
	}
	if r == nil || md == nil {
		t.Fatal("missing readback")
	}
	data, err := io.ReadAll(r)
	closeErr := r.Close()
	if err != nil || closeErr != nil {
		t.Fatalf("readback: %v %v", err, closeErr)
	}
	return md.GetId().GetOpaqueId(), sha256.Sum256(data)
}
func TestExclusiveConcurrentPublication(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	for i := 0; i < 12; i++ {
		name := uuid.NewString()
		type result struct {
			id, session string
			data        []byte
			err         error
		}
		out := make(chan result, 2)
		start := make(chan struct{})
		var wg sync.WaitGroup
		for _, data := range [][]byte{[]byte("fixture-alpha"), []byte("fixture-bravo")} {
			wg.Add(1)
			go func(data []byte) {
				defer wg.Done()
				id := uuid.NewString()
				<-start
				session := uuid.NewString()
				res, err := exclusivePrepare(ctx, f, space, id, session, name, data)
				if err == nil && (res == nil || !res.Committed) {
					err = errtypes.InternalError("not committed")
				}
				out <- result{id, session, data, err}
			}(data)
		}
		close(start)
		wg.Wait()
		close(out)
		var winner result
		wins, collisions := 0, 0
		for r := range out {
			if r.err == nil {
				wins++
				winner = r
				continue
			}
			if _, ok := r.err.(errtypes.AlreadyExists); !ok {
				t.Fatalf("unexpected loser: %T %v", r.err, r.err)
			}
			assertNoExclusiveResidue(t, f, space, r.id, r.session)
			collisions++
		}
		if wins != 1 || collisions != 1 {
			t.Fatalf("wins=%d collisions=%d", wins, collisions)
		}
		id, sum := readExclusiveFixture(t, ctx, f, space, name)
		if id != winner.id || sum != sha256.Sum256(winner.data) {
			t.Fatal("winner identity or content changed")
		}
		loserID, loserSession := uuid.NewString(), uuid.NewString()
		if _, err := exclusivePrepare(ctx, f, space, loserID, loserSession, name, []byte("collision")); err == nil {
			t.Fatal("existing name overwritten")
		}
		assertNoExclusiveResidue(t, f, space, loserID, loserSession)
		id, sum = readExclusiveFixture(t, ctx, f, space, name)
		if id != winner.id || sum != sha256.Sum256(winner.data) {
			t.Fatal("collision changed existing content")
		}
	}
}
func TestExclusivePermissionRecheckAndOccupiedPlaceholder(t *testing.T) {
	ctx, f, space, p := exclusiveFixture(t)
	id := uuid.NewString()
	if _, err := exclusivePrepare(ctx, f, space, id, uuid.NewString(), "original", []byte("original")); err != nil {
		t.Fatal(err)
	}
	if _, err := exclusivePrepare(ctx, f, space, id, uuid.NewString(), "other", []byte("bad")); err == nil {
		t.Fatal("occupied node admitted")
	}
	p.denied.Store(true)
	if _, err := exclusivePrepare(ctx, f, space, uuid.NewString(), uuid.NewString(), "denied", []byte("bad")); err == nil {
		t.Fatal("revoked parent upload admitted")
	}
	p.denied.Store(false)
	got, sum := readExclusiveFixture(t, ctx, f, space, "original")
	if got != id || sum != sha256.Sum256([]byte("original")) {
		t.Fatal("rejection changed original")
	}
	for _, name := range []string{"other", "denied"} {
		ref := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: name}
		if _, err := f.GetMD(ctx, ref, nil, nil); err == nil {
			t.Fatal("unexpected rejected destination")
		}
	}
}

func assertNoExclusiveResidue(t *testing.T, f storage.FS, space, id, session string) {
	t.Helper()
	driver := f.(*Decomposedfs)
	bs, err := blobstore.New(driver.o.Root)
	if err != nil {
		t.Fatal(err)
	}
	n := node.New(space, id, "", "", 0, session, provider.ResourceType_RESOURCE_TYPE_FILE, nil, driver.lu)
	for _, path := range []string{driver.lu.InternalPath(space, id), bs.Path(n)} {
		if _, err := os.Lstat(path); !os.IsNotExist(err) {
			t.Fatalf("rejected node or blob remains: %v", err)
		}
	}
}

func TestExclusiveQuotaAndTruncatedSourceCleanup(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t, 16)
	id := uuid.NewString()
	if _, err := exclusivePrepare(ctx, f, space, id, uuid.NewString(), "original", []byte("original")); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		size int64
		data []byte
	}{
		{"quota", 32, bytes.Repeat([]byte("x"), 32)},
		{"short", 7, []byte("abc")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			newID, session := uuid.NewString(), uuid.NewString()
			ref := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: newID}}
			_, err := f.PrepareUpload(ctx, ref, session, storage.UploadInfo{
				IfNoneMatch: "*", ParentID: space, Name: tc.name, Size: tc.size,
				Source: &storage.UploadSource{Body: io.NopCloser(bytes.NewReader(tc.data)), Length: tc.size},
			})
			if err == nil {
				t.Fatal("invalid upload admitted")
			}
			if tc.name == "quota" {
				if _, ok := err.(errtypes.InsufficientStorage); !ok {
					t.Fatalf("expected quota failure, got %T %v", err, err)
				}
			}
			assertNoExclusiveResidue(t, f, space, newID, session)
			target := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: tc.name}
			if _, err := f.GetMD(ctx, target, nil, nil); err == nil {
				t.Fatal("failed upload became visible")
			}
			got, sum := readExclusiveFixture(t, ctx, f, space, "original")
			if got != id || sum != sha256.Sum256([]byte("original")) {
				t.Fatal("original changed")
			}
		})
	}
}
