// SPDX-License-Identifier: Apache-2.0
package ocdav

import (
	"context"
	"net/http/httptest"
	"testing"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/rs/zerolog"
	"google.golang.org/grpc"
)

type moveFixture struct {
	gateway.GatewayAPIClient
	sourceCode, moveCode  rpc.Code
	occupied              bool
	stats, moves, deletes int
}

func (f *moveFixture) Stat(_ context.Context, req *provider.StatRequest, _ ...grpc.CallOption) (*provider.StatResponse, error) {
	f.stats++
	code := rpc.Code_CODE_OK
	info := &provider.ResourceInfo{Id: &provider.ResourceId{StorageId: "fixture", SpaceId: "space", OpaqueId: "file"}, Etag: "\"fresh\"", Name: "old.md"}
	switch req.GetRef().GetPath() {
	case "./old.md":
		if f.sourceCode != 0 {
			code = f.sourceCode
		}
	case "./new.md":
		if !f.occupied && f.moves == 0 {
			code = rpc.Code_CODE_NOT_FOUND
		}
	case ".":
		info.Id.OpaqueId = "space"
	default:
		code = rpc.Code_CODE_NOT_FOUND
	}
	return &provider.StatResponse{Status: &rpc.Status{Code: code}, Info: info}, nil
}
func (f *moveFixture) Move(_ context.Context, _ *provider.MoveRequest, _ ...grpc.CallOption) (*provider.MoveResponse, error) {
	f.moves++
	code := f.moveCode
	if code == 0 {
		code = rpc.Code_CODE_OK
	}
	return &provider.MoveResponse{Status: &rpc.Status{Code: code}}, nil
}
func (f *moveFixture) Delete(_ context.Context, _ *provider.DeleteRequest, _ ...grpc.CallOption) (*provider.DeleteResponse, error) {
	f.deletes++
	return &provider.DeleteResponse{Status: &rpc.Status{Code: rpc.Code_CODE_OK}}, nil
}
func TestMoveSourcePreflight(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		match                []string
		overwrite            string
		occupied             bool
		sourceCode, moveCode rpc.Code
		want, moves, deletes int
	}{
		{"ordinary", nil, "F", false, 0, 0, 201, 1, 0},
		{"matching", []string{"\"fresh\""}, "F", false, 0, 0, 201, 1, 0},
		{"stale", []string{"\"old\""}, "F", false, 0, 0, 412, 0, 0},
		{"stale-overwrite", []string{"\"old\""}, "T", true, 0, 0, 412, 0, 0},
		{"weak", []string{"W/\"fresh\""}, "F", false, 0, 0, 412, 0, 0},
		{"malformed-list", []string{"\"fresh\", "}, "F", false, 0, 0, 412, 0, 0},
		{"multi-tag", []string{"\"old\"", "\"fresh\""}, "F", false, 0, 0, 201, 1, 0},
		{"wildcard", []string{"*"}, "F", false, 0, 0, 201, 1, 0},
		{"collision", []string{"\"fresh\""}, "F", true, 0, 0, 412, 0, 0},
		{"late-collision", []string{"\"fresh\""}, "F", false, 0, rpc.Code_CODE_ALREADY_EXISTS, 412, 1, 0},
		{"overwrite-compatible", nil, "T", true, 0, 0, 204, 1, 1},
		{"permission-denied", []string{"\"fresh\""}, "F", false, rpc.Code_CODE_PERMISSION_DENIED, 0, 403, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := &moveFixture{sourceCode: tc.sourceCode, moveCode: tc.moveCode, occupied: tc.occupied}
			s := &svc{gatewaySelector: exclusiveGatewaySelector{client: f}}
			req := httptest.NewRequest("MOVE", "http://fixture.invalid/old.md", nil)
			req.Header.Set("Overwrite", tc.overwrite)
			for _, v := range tc.match {
				req.Header.Add("If-Match", v)
			}
			id := &provider.ResourceId{StorageId: "fixture", SpaceId: "space", OpaqueId: "space"}
			w := httptest.NewRecorder()
			s.handleMove(context.Background(), w, req, &provider.Reference{ResourceId: id, Path: "./old.md"}, &provider.Reference{ResourceId: id, Path: "./new.md"}, zerolog.Nop())
			if w.Code != tc.want || f.moves != tc.moves || f.deletes != tc.deletes {
				t.Fatalf("status=%d stats=%d moves=%d deletes=%d; want %d/%d/%d", w.Code, f.stats, f.moves, f.deletes, tc.want, tc.moves, tc.deletes)
			}
			if tc.name == "stale-overwrite" && f.stats != 1 {
				t.Fatal("stale request inspected destination")
			}
			if tc.moves == 1 && tc.moveCode == 0 && w.Header().Get("ETag") != "\"fresh\"" {
				t.Fatal("missing verified ETag")
			}
		})
	}
}

var _ gateway.GatewayAPIClient = (*moveFixture)(nil)
