// SPDX-License-Identifier: Apache-2.0

package svc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	userpb "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	typesv1beta1 "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	revactx "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/status"
	"google.golang.org/grpc"

	"github.com/opencloud-eu/opencloud/pkg/log"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/config"
)

// tree is a gateway which knows folders only by their ID.
type tree struct {
	gateway.GatewayAPIClient
	spaces  []*provider.StorageSpace
	folders map[string][]*provider.ResourceInfo
	etag    string
	block   chan struct{}
}

func at(id string) *provider.ResourceId {
	return &provider.ResourceId{StorageId: "st", SpaceId: "sp", OpaqueId: id}
}

func (t *tree) ListStorageSpaces(ctx context.Context, _ *provider.ListStorageSpacesRequest, _ ...grpc.CallOption) (*provider.ListStorageSpacesResponse, error) {
	return &provider.ListStorageSpacesResponse{Status: status.NewOK(ctx), StorageSpaces: t.spaces}, nil
}

func (t *tree) Stat(ctx context.Context, _ *provider.StatRequest, _ ...grpc.CallOption) (*provider.StatResponse, error) {
	return &provider.StatResponse{Status: status.NewOK(ctx), Info: &provider.ResourceInfo{Etag: t.etag}}, nil
}

func (t *tree) ListContainer(ctx context.Context, in *provider.ListContainerRequest, _ ...grpc.CallOption) (*provider.ListContainerResponse, error) {
	if keys := in.GetArbitraryMetadataKeys(); len(keys) != 1 || keys[0] != checksumsKey {
		return nil, errors.New("the checksums are not asked for")
	}
	if t.block != nil {
		<-t.block
	}
	infos, ok := t.folders[in.GetRef().GetResourceId().GetOpaqueId()]
	if !ok {
		return &provider.ListContainerResponse{Status: status.NewNotFound(ctx, "gone")}, nil
	}
	return &provider.ListContainerResponse{Status: status.NewOK(ctx), Infos: infos}, nil
}

func aFile(id, name string, size uint64, sum string) *provider.ResourceInfo {
	return &provider.ResourceInfo{Id: at(id), Name: name, Type: provider.ResourceType_RESOURCE_TYPE_FILE, Size: size, Mtime: &typesv1beta1.Timestamp{Seconds: 1766836800},
		Checksum: &provider.ResourceChecksum{Type: provider.ResourceChecksumType_RESOURCE_CHECKSUM_TYPE_SHA1, Sum: sum}}
}

func aFolder(id, name string) *provider.ResourceInfo {
	return &provider.ResourceInfo{Id: at(id), Name: name, Type: provider.ResourceType_RESOURCE_TYPE_CONTAINER}
}

func TestCountFiles(t *testing.T) {
	client := &tree{folders: map[string][]*provider.ResourceInfo{
		"root":  {aFile("1", "Lake.MOV", 900, "a"), aFolder("trips", "Trips"), aFolder("gone", "Gone"), aFile("2", ".profile", 3, "b"), aFile("3", "empty", 0, "e"), aFile("4", "also empty", 0, "e")},
		"trips": {aFile("5", "Lake copy.mov", 900, "a"), aFolder("deep", "Deep"), aFile("6", "same size.mov", 900, "c")},
		"deep":  {aFile("7", "Lake again.mov", 900, "a"), aFile("8", "x.averyveryverylongending", 1, "f"), aFile("9", "no sum.txt", 5, "")},
	}}
	got, err := countFiles(t.Context(), client, at("root"))
	if err != nil {
		t.Fatal(err)
	}
	if got.Files != 9 || got.Folders != 3 || got.Bytes != 3609 || !got.Incomplete {
		t.Errorf("counted %d files, %d folders, %d bytes, incomplete %v", got.Files, got.Folders, got.Bytes, got.Incomplete)
	}
	if e := got.Ends; len(e) != 3 || e[0] != (analyticsEnd{"mov", 4, 3600}) || e[1] != (analyticsEnd{"txt", 1, 5}) || e[2] != (analyticsEnd{"", 4, 4}) {
		t.Errorf("ends %+v", e)
	}
	if got.Repeated != 1 || got.Spare != 1800 || len(got.Groups) != 1 || got.Groups[0].Copies != 3 || got.Groups[0].Items[2].Path != "Trips/Deep" {
		t.Errorf("repeated %d, %d bytes: %+v", got.Repeated, got.Spare, got.Groups)
	}
	if l := got.Largest; len(l) != 9 || l[0].Name != "Lake.MOV" || l[0].ID != "st$sp!1" || l[0].Modified != "2025-12-27T12:00:00Z" {
		t.Errorf("largest %+v", l)
	}
	delete(client.folders, "root")
	if _, err := countFiles(t.Context(), client, at("root")); err == nil {
		t.Error("the top folder cannot be read, and there is an answer")
	}
}

func TestCountFilesKeepsTheLargest(t *testing.T) {
	var infos []*provider.ResourceInfo
	for i := range 777 {
		infos = append(infos, aFile(fmt.Sprint(i), fmt.Sprintf("%d.bin", i), uint64(i*7919%777), ""))
	}
	got, err := countFiles(t.Context(), &tree{folders: map[string][]*provider.ResourceInfo{"root": infos}}, at("root"))
	if err != nil || len(got.Largest) != analyticsLargest {
		t.Fatalf("%v, %d", err, len(got.Largest))
	}
	for i, item := range got.Largest {
		if item.Size != uint64(776-i) {
			t.Fatalf("place %d has %d", i, item.Size)
		}
	}
}

// Everybody gets the numbers of the own space, and of nothing else.
func TestGetAnalytics(t *testing.T) {
	space := func(owner, kind, root string) *provider.StorageSpace {
		return &provider.StorageSpace{SpaceType: kind, Root: at(root), Owner: &userpb.User{Id: &userpb.UserId{OpaqueId: owner}}}
	}
	client := &tree{etag: "1", block: make(chan struct{}), spaces: []*provider.StorageSpace{space("alice", "project", "team"), space("bob", "personal", "bobs"), space("alice", "personal", "root")},
		folders: map[string][]*provider.ResourceInfo{"root": {aFile("1", "a.txt", 5, "a")}, "bobs": {aFile("2", "secret.txt", 9, "b")}, "team": {aFile("3", "team.txt", 9, "c")}}}
	g := Graph{analytics: newAnalyticsKeeper(), BaseGraphService: BaseGraphService{logger: new(log.NopLogger()), config: &config.Config{}, gatewaySelector: oneGateway{client}}}
	ask := func(me string) (int, analytics) {
		r := httptest.NewRequest(http.MethodGet, "/graph/v1beta1/me/drive/analytics", nil)
		w := httptest.NewRecorder()
		g.GetAnalytics(w, r.WithContext(revactx.ContextSetUser(r.Context(), &userpb.User{Id: &userpb.UserId{OpaqueId: me}})))
		var got analytics
		if w.Code < 400 && json.Unmarshal(w.Body.Bytes(), &got) != nil {
			t.Fatalf("unreadable: %s", w.Body)
		}
		return w.Code, got
	}
	for range 3 {
		if code, got := ask("alice"); code != http.StatusAccepted || got.State != "counting" {
			t.Fatalf("while counting: %d %+v", code, got)
		}
	}
	close(client.block)
	var got analytics
	for code := 0; code != http.StatusOK; time.Sleep(time.Millisecond) {
		code, got = ask("alice")
	}
	if got.Files != 1 || got.Largest[0].Name != "a.txt" {
		t.Errorf("alice got %+v", got)
	}
	if code, _ := ask("carol"); code != http.StatusNotFound {
		t.Errorf("carol has no space and got %d", code)
	}
	w := httptest.NewRecorder()
	g.GetAnalytics(w, httptest.NewRequest(http.MethodGet, "/", nil))
	if w.Code < 400 {
		t.Errorf("nobody is signed in, and the answer is %d", w.Code)
	}
}

func TestAnalyticsKeeper(t *testing.T) {
	k, now, counted := newAnalyticsKeeper(), time.Now(), 0
	done := make(chan struct{})
	ask := func(etag string, later time.Duration, fail bool) *analytics {
		return k.answer("me", etag, now.Add(later), func() (*analytics, error) {
			defer func() { done <- struct{}{} }()
			counted++
			if fail {
				return nil, errors.New("no")
			}
			return &analytics{At: now.Add(later), Files: counted}, nil
		})
	}
	settle := func() {
		<-done
		for k.mu.Lock(); k.runs["me"] != nil && !k.runs["me"].done; k.mu.Lock() {
			k.mu.Unlock()
			time.Sleep(time.Millisecond)
		}
		k.mu.Unlock()
	}
	for _, step := range []struct {
		etag  string
		later time.Duration
		fail  bool
		want  int
	}{{"a", 0, true, 0}, {"a", 0, false, 0}, {"a", time.Minute, false, 2}, {"b", time.Minute, false, 2}, {"a", 40 * time.Minute, false, 2}, {"b", 41 * time.Minute, false, 0}, {"b", 42 * time.Minute, false, 3}, {"b", 3 * time.Hour, false, 0}} {
		got := ask(step.etag, step.later, step.fail)
		if (got == nil) != (step.want == 0) || got != nil && got.Files != step.want {
			t.Fatalf("%+v: got %+v", step, got)
		}
		if got == nil {
			settle()
		}
	}
}
