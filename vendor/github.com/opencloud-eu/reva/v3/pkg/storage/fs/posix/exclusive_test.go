// SPDX-License-Identifier: Apache-2.0
package posix

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	permissions "github.com/cs3org/go-cs3apis/cs3/permissions/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/google/uuid"
	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"github.com/opencloud-eu/reva/v3/pkg/storage/fs/posix/blobstore"
	"github.com/opencloud-eu/reva/v3/pkg/storage/fs/posix/idcache"
	"github.com/opencloud-eu/reva/v3/pkg/storage/fs/posix/options"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"github.com/rs/zerolog"
	"google.golang.org/grpc"
)

type allowAll struct {
	permissions.UnimplementedPermissionsAPIServer
}

func (allowAll) CheckPermission(context.Context, *permissions.CheckPermissionRequest) (*permissions.CheckPermissionResponse, error) {
	return &permissions.CheckPermissionResponse{Status: &rpc.Status{Code: rpc.Code_CODE_OK}}, nil
}

// permissionService grants every global permission, over the loopback interface.
// Permissions on items are decided by the driver itself.
func permissionService(t *testing.T) string {
	t.Helper()
	// Connections are kept by address for the whole test run. A port can come back in a
	// later test, which would then get the dead connection of an earlier one.
	address := filepath.Join(t.TempDir(), "p")
	l, err := net.Listen("unix", address)
	if err != nil {
		t.Fatal(err)
	}
	s := grpc.NewServer()
	permissions.RegisterPermissionsAPIServer(s, allowAll{})
	go func() { _ = s.Serve(l) }()
	t.Cleanup(s.Stop)
	return "unix:" + address
}

// exclusivePosixFixture is the real driver on a disposable directory with the
// real id cache on an embedded server.
func exclusivePosixFixture(t *testing.T) (context.Context, storage.FS, string, string) {
	t.Helper()
	ns, err := server.NewServer(&server.Options{DontListen: true, JetStream: true, StoreDir: t.TempDir(), NoLog: true, NoSigs: true})
	if err != nil {
		t.Fatal(err)
	}
	go ns.Start()
	if !ns.ReadyForConnections(10 * time.Second) {
		t.Fatal("embedded server is not ready")
	}
	t.Cleanup(func() { ns.Shutdown(); ns.WaitForShutdown() })
	nc, err := nats.Connect("", nats.InProcessServer(ns))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatal(err)
	}
	caches := make([]*idcache.IDCache, 2)
	for i, bucket := range []string{"ids", "history"} {
		kv, err := js.CreateKeyValue(context.Background(), jetstream.KeyValueConfig{Bucket: bucket, Storage: jetstream.MemoryStorage})
		if err != nil {
			t.Fatal(err)
		}
		if caches[i], err = idcache.NewStoreIDCache(kv); err != nil {
			t.Fatal(err)
		}
	}
	root := t.TempDir()
	o, err := options.New(map[string]interface{}{
		"root": root, "permissionssvc": permissionService(t), "permissionssvc_tls_mode": "off",
		"personalspacepath_template": "users/{{.User.Username}}", "generalspacepath_template": "projects/{{.SpaceId}}",
		"idcache": map[string]interface{}{"cache_store": "nats-js-kv"}, "filemetadatacache": map[string]interface{}{"cache_store": "memory"},
		"revisions_cleanup_async": false,
	})
	if err != nil {
		t.Fatal(err)
	}
	log := zerolog.Nop()
	f, err := New(o, nil, caches[0], caches[1], &log)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Shutdown(context.Background()) })
	u := &user.User{Id: &user.UserId{OpaqueId: uuid.NewString(), Type: user.UserType_USER_TYPE_PRIMARY}, Username: "fixture"}
	ctx := ctxpkg.ContextSetUser(context.Background(), u)
	created, err := f.CreateStorageSpace(ctx, &provider.CreateStorageSpaceRequest{Type: "personal", Name: "Fixture", Owner: u})
	if err != nil || created.GetStorageSpace() == nil {
		t.Fatalf("space: %v %v", err, created.GetStatus())
	}
	return ctx, f, created.GetStorageSpace().GetRoot().GetSpaceId(), filepath.Join(root, "users", "fixture")
}

func visibleNames(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), ".") {
			names = append(names, e.Name())
		}
	}
	return names
}

func assertNoStagedNodes(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(dir, blobstore.TMPDir))
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("%d staged files remain", len(entries))
	}
}

func TestExclusiveUploadCapability(t *testing.T) {
	_, f, _, _ := exclusivePosixFixture(t)
	capable, ok := f.(storage.ExclusiveUploadCreator)
	if !ok || !capable.SupportsExclusiveUpload() {
		t.Fatal("the posix driver publishes names exclusively")
	}
}

// Many writers start an upload of the same new name before any of them delivers
// its content, and then all deliver at once.
func TestExclusiveContention(t *testing.T) {
	ctx, f, space, dir := exclusivePosixFixture(t)
	log := zerolog.Nop()
	sessions := t.TempDir()
	store := upload.NewFileStore(sessions, upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	const writers, rounds = 8, 25
	for round := 0; round < rounds; round++ {
		name := "contended-" + uuid.NewString()
		dest := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: name}
		type result struct {
			index int
			err   error
		}
		data, ids := make([][]byte, writers), make([]string, writers)
		for i := range ids {
			data[i] = bytes.Repeat([]byte{byte('a' + i)}, 4096+i)
			res, err := c.InitiateUpload(ctx, dest, int64(len(data[i])), map[string]string{"if-none-match": "*", "providerID": "fixture"})
			if err != nil {
				t.Fatal(err)
			}
			ids[i] = res["simple"]
		}
		out, start := make(chan result, writers), make(chan struct{})
		var wg sync.WaitGroup
		for i := range ids {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_, err := c.Upload(context.Background(), upload.Request{Ref: &provider.Reference{Path: "/" + ids[i]}, Body: io.NopCloser(bytes.NewReader(data[i])), Length: int64(len(data[i]))}, nil)
				out <- result{i, err}
			}()
		}
		close(start)
		wg.Wait()
		close(out)
		winner := -1
		for r := range out {
			if r.err == nil {
				if winner >= 0 {
					t.Fatal("two writers created the same name")
				}
				winner = r.index
				continue
			}
			switch r.err.(type) {
			case errtypes.AlreadyExists, errtypes.Aborted:
			default:
				t.Fatalf("unexpected refusal: %T %v", r.err, r.err)
			}
		}
		if winner < 0 {
			t.Fatal("no writer succeeded")
		}
		stored, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		if sha256.Sum256(stored) != sha256.Sum256(data[winner]) {
			t.Fatal("stored content is not the winner's")
		}
		// A late upload is refused as well and changes nothing.
		if _, err := c.InitiateUpload(ctx, dest, 5, map[string]string{"if-none-match": "*", "providerID": "fixture"}); err == nil {
			t.Fatal("existing name admitted")
		}
	}
	if n := len(visibleNames(t, dir)); n != rounds {
		t.Fatalf("%d files, want %d", n, rounds)
	}
	assertNoStagedNodes(t, dir)
	if left, err := os.ReadDir(sessions); err != nil || len(left) != 0 {
		t.Fatalf("session residue: %d %v", len(left), err)
	}
}

// A file that appears on disk behind the server's back, as with a restore or a
// shared folder, is not replaced either.
func TestExclusiveUploadKeepsForeignFile(t *testing.T) {
	ctx, f, space, dir := exclusivePosixFixture(t)
	log := zerolog.Nop()
	store := upload.NewFileStore(t.TempDir(), upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: "report.txt"}
	res, err := c.InitiateUpload(ctx, dest, 3, map[string]string{"if-none-match": "*", "providerID": "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "report.txt"), []byte("foreign"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Upload(context.Background(), upload.Request{Ref: &provider.Reference{Path: "/" + res["simple"]}, Body: io.NopCloser(strings.NewReader("new")), Length: 3}, nil); err == nil {
		t.Fatal("foreign file replaced")
	}
	kept, err := os.ReadFile(filepath.Join(dir, "report.txt"))
	if err != nil || string(kept) != "foreign" {
		t.Fatalf("foreign file changed: %q %v", kept, err)
	}
	assertNoStagedNodes(t, dir)
}

// put creates a file with the given content through the driver.
func put(t *testing.T, ctx context.Context, c upload.Coordinator, space, name, content string) *provider.ResourceId {
	t.Helper()
	ref := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: name}
	res, err := c.InitiateUpload(ctx, ref, int64(len(content)), map[string]string{"if-none-match": "*", "providerID": "fixture"})
	if err != nil {
		t.Fatal(err)
	}
	info, err := c.Upload(context.Background(), upload.Request{Ref: &provider.Reference{Path: "/" + res["simple"]}, Body: io.NopCloser(strings.NewReader(content)), Length: int64(len(content))}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return info.GetId()
}

// compete runs one action per item at the same moment and requires exactly one
// success; every other one must report that the name is taken.
func compete(t *testing.T, items int, action func(int) error) int {
	t.Helper()
	errs, start := make([]error, items), make(chan struct{})
	var wg sync.WaitGroup
	for i := range items {
		wg.Go(func() { <-start; errs[i] = action(i) })
	}
	close(start)
	wg.Wait()
	winner := -1
	for i, err := range errs {
		if err == nil {
			if winner >= 0 {
				t.Fatal("two items took the same name")
			}
			winner = i
		} else if _, ok := err.(errtypes.IsAlreadyExists); !ok {
			t.Fatalf("unexpected refusal: %T %v", err, err)
		}
	}
	if winner < 0 {
		t.Fatal("nothing took the name")
	}
	return winner
}

// Several files are renamed, or restored, to one name at once: one succeeds, and
// no content is lost.
func TestMoveAndRestoreNeverReplace(t *testing.T) {
	ctx, f, space, dir := exclusivePosixFixture(t)
	log := zerolog.Nop()
	store := upload.NewFileStore(t.TempDir(), upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	root := &provider.ResourceId{SpaceId: space, OpaqueId: space}
	const items, rounds = 6, 25
	for round := range rounds {
		ids, names := make([]*provider.ResourceId, items), make([]string, items)
		for i := range items {
			names[i] = fmt.Sprintf("%d-%d", round, i)
			ids[i] = put(t, ctx, c, space, names[i], "content "+names[i])
		}
		at := func(name string) *provider.Reference { return &provider.Reference{ResourceId: root, Path: "./" + name} }
		read := func(name string) string {
			t.Helper()
			got, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatal(err)
			}
			return string(got)
		}
		moved := fmt.Sprintf("moved-%d", round)
		winner := compete(t, items, func(i int) error {
			_, err := f.Move(ctx, &provider.Reference{ResourceId: ids[i], Path: "."}, at(moved))
			return err
		})
		if got := read(moved); got != "content "+names[winner] {
			t.Fatalf("moved file holds %q", got)
		}
		losers := []int{}
		for i := range items {
			if i != winner {
				losers = append(losers, i)
				if got := read(names[i]); got != "content "+names[i] {
					t.Fatalf("refused move changed %s: %q", names[i], got)
				}
				if _, err := f.Delete(ctx, &provider.Reference{ResourceId: ids[i], Path: "."}); err != nil {
					t.Fatal(err)
				}
			}
		}
		restored := fmt.Sprintf("restored-%d", round)
		restore := func(i int, name string) error {
			_, err := f.RestoreRecycleItem(ctx, &provider.Reference{ResourceId: root}, ids[i].GetOpaqueId(), "", at(name))
			return err
		}
		first := losers[compete(t, len(losers), func(n int) error { return restore(losers[n], restored) })]
		if got := read(restored); got != "content "+names[first] {
			t.Fatalf("restored file holds %q", got)
		}
		// The refused ones are still in the trash and can be restored elsewhere.
		for _, i := range losers {
			if i == first {
				continue
			}
			if err := restore(i, names[i]); err != nil {
				t.Fatal(err)
			}
			if got := read(names[i]); got != "content "+names[i] {
				t.Fatalf("restored %s holds %q", names[i], got)
			}
		}
	}
	if n := len(visibleNames(t, dir)); n != items*rounds {
		t.Fatalf("%d files, want %d", n, items*rounds)
	}
}
