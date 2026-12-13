// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"io"
	"os"
	"sync"
	"testing"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"github.com/rs/zerolog"
)

func TestExclusiveSessionLifecycle(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	initiator := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}, Path: "race"}
	data := [][]byte{[]byte("alpha"), []byte("bravo")}
	ids := make([]string, 2)
	nodes := make([]string, 2)
	for i := range ids {
		res, err := initiator.InitiateUpload(ctx, dest, int64(len(data[i])), map[string]string{"if-none-match": "*", "providerID": "fixture"})
		if err != nil {
			t.Fatal(err)
		}
		ids[i] = res["simple"]
		session, err := store.Get(ctx, ids[i])
		if err != nil {
			t.Fatal(err)
		}
		if session.Metadata()["if-none-match"] != "*" || session.NodeExists() {
			t.Fatal("lost exclusive intent")
		}
		nodes[i] = session.NodeID()
	}
	// Recreate coordinator and file store: no in-memory session from initiation.
	restarted := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	receiver := upload.NewCoordinator(f, restarted, "", nil)
	type result struct {
		index int
		info  *provider.ResourceInfo
		err   error
	}
	out := make(chan result, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range ids {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			body := io.NopCloser(bytes.NewReader(data[i]))
			defer body.Close()
			info, err := receiver.Upload(context.Background(), upload.Request{Ref: &provider.Reference{Path: "/" + ids[i]}, Body: body, Length: int64(len(data[i]))}, nil)
			out <- result{i, info, err}
		}(i)
	}
	close(start)
	wg.Wait()
	close(out)
	wins, losses := 0, 0
	for r := range out {
		if r.err != nil {
			if _, ok := r.err.(errtypes.AlreadyExists); !ok {
				t.Fatalf("unexpected collision: %T %v", r.err, r.err)
			}
			losses++
			assertNoExclusiveResidue(t, f, space, nodes[r.index], ids[r.index])
			continue
		}
		wins++
		id, hash := readExclusiveFixture(t, ctx, f, space, "race")
		if id != nodes[r.index] || r.info.GetId().GetOpaqueId() != id || hash != sha256.Sum256(data[r.index]) {
			t.Fatal("wrong winner")
		}
	}
	if wins != 1 || losses != 1 {
		t.Fatalf("wins %d losses %d", wins, losses)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("session residue: %d %v", len(entries), err)
	}
	if _, err := initiator.InitiateUpload(ctx, dest, 5, map[string]string{"if-none-match": "*"}); err == nil {
		t.Fatal("existing file admitted")
	}
}

func TestExclusiveSessionChecksumAndPermission(t *testing.T) {
	ctx, f, space, p := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	for _, name := range []string{"checksum", "denied"} {
		dest := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: name}
		md := map[string]string{"if-none-match": "*", "providerID": "fixture"}
		if name == "checksum" {
			md["checksum"] = "sha1 0000000000000000000000000000000000000000"
		}
		ids, err := c.InitiateUpload(ctx, dest, 3, md)
		if err != nil {
			t.Fatal(err)
		}
		s, err := store.Get(ctx, ids["simple"])
		if err != nil {
			t.Fatal(err)
		}
		if name == "denied" {
			p.denied.Store(true)
		}
		body := io.NopCloser(bytes.NewReader([]byte("abc")))
		_, err = c.Upload(context.Background(), upload.Request{Ref: &provider.Reference{Path: ids["simple"]}, Body: body, Length: 3}, nil)
		body.Close()
		p.denied.Store(false)
		if err == nil {
			t.Fatal("bad upload accepted")
		}
		assertNoExclusiveResidue(t, f, space, s.NodeID(), s.ID())
		if _, err := f.GetMD(ctx, dest, nil, nil); err == nil {
			t.Fatal("bad upload visible")
		}
		if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
			t.Fatalf("session residue: %d %v", len(entries), err)
		}
	}
}

func TestExclusiveSimpleLengthAdmission(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: "length"}
	ids, err := c.InitiateUpload(ctx, dest, 3, map[string]string{"if-none-match": "*"})
	if err != nil {
		t.Fatal(err)
	}
	ref := &provider.Reference{Path: ids["simple"]}
	body := bytes.NewReader([]byte("abcdef"))
	if _, err := c.Upload(context.Background(), upload.Request{Ref: ref, Body: io.NopCloser(body), Length: 6}, nil); err == nil {
		t.Fatal("different length accepted")
	}
	if body.Len() != 6 {
		t.Fatal("body read before length admission")
	}
	s, err := store.Get(ctx, ids["simple"])
	if err != nil || s.Offset() != 0 {
		t.Fatal("length mismatch changed session")
	}
	if _, err := c.Upload(context.Background(), upload.Request{Ref: ref, Body: io.NopCloser(body), Length: 3}, nil); err == nil {
		t.Fatal("overlong body accepted")
	}
	if body.Len() != 2 {
		t.Fatal("overlong body not bounded to size plus one")
	}
	s, err = store.Get(ctx, ids["simple"])
	if err != nil || s.Offset() != 4 {
		t.Fatal("unexpected staged size")
	}
	if _, err := c.Upload(context.Background(), upload.Request{Ref: ref, Body: io.NopCloser(bytes.NewReader([]byte("abc"))), Length: 3}, nil); err == nil {
		t.Fatal("unsafe replay accepted")
	}
	assertNoExclusiveResidue(t, f, space, s.NodeID(), s.ID())
	if _, err := f.GetMD(ctx, dest, nil, nil); err == nil {
		t.Fatal("invalid upload visible")
	}
	// No automatic retry or deletion of an uncertain staged session.
}

func TestExclusiveResumableSessionReopen(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	c := upload.NewCoordinator(f, store, "", nil)
	dest := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: "resume"}
	ids, err := c.InitiateUpload(ctx, dest, 6, map[string]string{"if-none-match": "*"})
	if err != nil {
		t.Fatal(err)
	}
	id := ids["tus"]
	up, err := c.GetUpload(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	if n, err := up.WriteChunk(context.Background(), 0, bytes.NewReader([]byte("abc"))); err != nil || n != 3 {
		t.Fatalf("first chunk %d %v", n, err)
	}
	reopened := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	c = upload.NewCoordinator(f, reopened, "", nil)
	up, err = c.GetUpload(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	info, err := up.GetInfo(context.Background())
	if err != nil || info.Offset != 3 || info.Size != 6 {
		t.Fatal("checkpoint did not survive reconstruction")
	}
	if _, err := up.WriteChunk(context.Background(), 0, bytes.NewReader([]byte("abc"))); err == nil {
		t.Fatal("stale offset accepted")
	}
	if n, err := up.WriteChunk(context.Background(), 3, bytes.NewReader([]byte("def"))); err != nil || n != 3 {
		t.Fatalf("second chunk %d %v", n, err)
	}
	if err := up.FinishUpload(context.Background()); err != nil {
		t.Fatal(err)
	}
	_, hash := readExclusiveFixture(t, ctx, f, space, "resume")
	if hash != sha256.Sum256([]byte("abcdef")) {
		t.Fatal("resumed content mismatch")
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("session residue %d %v", len(entries), err)
	}
}
