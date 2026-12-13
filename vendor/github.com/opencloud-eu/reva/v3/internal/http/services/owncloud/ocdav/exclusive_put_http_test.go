// SPDX-License-Identifier: Apache-2.0
package ocdav

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	"github.com/opencloud-eu/reva/v3/internal/http/services/datagateway"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/todo/pool"
	"github.com/opencloud-eu/reva/v3/pkg/utils"
	"github.com/rs/zerolog"
	"google.golang.org/grpc"
)

type exclusiveGateway struct {
	gateway.GatewayAPIClient
	endpoint string
	code     rpc.Code
	calls    atomic.Int32
}

func (g *exclusiveGateway) InitiateFileUpload(_ context.Context, r *provider.InitiateFileUploadRequest, _ ...grpc.CallOption) (*gateway.InitiateFileUploadResponse, error) {
	g.calls.Add(1)
	if !r.GetIfNotExist() || r.GetRef().GetPath() != "./file" || utils.ReadPlainFromOpaque(r.Opaque, "Upload-Length") != "3" {
		return &gateway.InitiateFileUploadResponse{Status: &rpc.Status{Code: rpc.Code_CODE_INVALID_ARGUMENT}}, nil
	}
	o := &types.Opaque{}
	utils.AppendPlainToOpaque(o, "created", "true")
	return &gateway.InitiateFileUploadResponse{Status: &rpc.Status{Code: g.code}, Opaque: o,
		Protocols: []*gateway.FileUploadProtocol{{Protocol: "simple", UploadEndpoint: g.endpoint, Token: "synthetic-transfer-fixture"}}}, nil
}

type exclusiveGatewaySelector struct{ client gateway.GatewayAPIClient }

func (s exclusiveGatewaySelector) Next(...pool.Option) (gateway.GatewayAPIClient, error) {
	return s.client, nil
}

func TestExclusivePutHTTPInitiation(t *testing.T) {
	var transfers atomic.Int32
	data := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		transfers.Add(1)
		b, err := io.ReadAll(r.Body)
		if err != nil || r.Method != http.MethodPut || r.ContentLength != 3 || string(b) != "abc" || r.Header.Get(datagateway.TokenTransportHeader) != "synthetic-transfer-fixture" {
			t.Error("incorrect forwarded upload")
			w.WriteHeader(400)
			return
		}
		w.Header().Set("OC-FileId", "fixture-id")
		w.WriteHeader(200)
	}))
	defer data.Close()
	for _, tc := range []struct {
		name             string
		code             rpc.Code
		hint             string
		want             int
		calls, transfers int32
	}{
		{"create", rpc.Code_CODE_OK, "", 201, 1, 1},
		{"matching hint", rpc.Code_CODE_OK, "3", 201, 1, 1},
		{"mismatched hint", rpc.Code_CODE_OK, "4", 400, 0, 0},
		{"collision", rpc.Code_CODE_ALREADY_EXISTS, "", 412, 1, 0},
		{"aborted", rpc.Code_CODE_ABORTED, "", 412, 1, 0},
		{"unsupported", rpc.Code_CODE_UNIMPLEMENTED, "", 501, 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := transfers.Load()
			g := &exclusiveGateway{endpoint: data.URL, code: tc.code}
			s := &svc{gatewaySelector: exclusiveGatewaySelector{client: g}, client: data.Client()}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				s.handlePut(r.Context(), w, r, &provider.Reference{Path: "./file"}, zerolog.Nop())
			}))
			defer server.Close()
			req, err := http.NewRequest(http.MethodPut, server.URL, strings.NewReader("abc"))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("If-None-Match", "*")
			if tc.hint != "" {
				req.Header.Set("Upload-Length", tc.hint)
			}
			res, err := server.Client().Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			io.Copy(io.Discard, res.Body)
			if res.StatusCode != tc.want || g.calls.Load() != tc.calls || transfers.Load()-before != tc.transfers {
				t.Fatalf("status=%d calls=%d transfers=%d", res.StatusCode, g.calls.Load(), transfers.Load()-before)
			}
			if tc.want == 201 && res.Header.Get("OC-FileId") != "fixture-id" {
				t.Fatal("missing resource identity")
			}
		})
	}
}

// The real HTTP handler must not send any content for ambiguous initiation
// responses, or report exclusive creation after an ambiguous transfer reply.
type responseGateway struct {
	gateway.GatewayAPIClient
	response *gateway.InitiateFileUploadResponse
}

func (g responseGateway) InitiateFileUpload(context.Context, *provider.InitiateFileUploadRequest, ...grpc.CallOption) (*gateway.InitiateFileUploadResponse, error) {
	return g.response, nil
}

func TestExclusivePutReceiptAdmission(t *testing.T) {
	var calls, redirects atomic.Int32
	redirectTarget := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirects.Add(1)
		w.WriteHeader(200)
	}))
	defer redirectTarget.Close()
	for _, tc := range []struct {
		name    string
		mode    string
		status  int
		receipt []string
		want    int
		sent    int32
	}{
		{"missing response", "nil", 200, []string{"fixture-id"}, 502, 0},
		{"missing status", "no-status", 200, []string{"fixture-id"}, 502, 0},
		{"missing created", "not-created", 200, []string{"fixture-id"}, 502, 0},
		{"no protocol", "no-protocol", 200, []string{"fixture-id"}, 502, 0},
		{"duplicate protocol", "duplicate", 200, []string{"fixture-id"}, 502, 0},
		{"relative endpoint", "relative", 200, []string{"fixture-id"}, 502, 0},
		{"userinfo endpoint", "userinfo", 200, []string{"fixture-id"}, 502, 0},
		{"fragment endpoint", "fragment", 200, []string{"fixture-id"}, 502, 0},
		{"redirect", "ok", 307, nil, 502, 1},
		{"partial", "ok", 206, nil, 502, 1},
		{"unexpected success", "ok", 204, nil, 502, 1},
		{"missing receipt", "ok", 200, nil, 502, 1},
		{"ambiguous receipt", "ok", 200, []string{"a", "b"}, 502, 1},
		{"empty receipt", "ok", 200, []string{" "}, 502, 1},
		{"combined receipt", "ok", 200, []string{"a,b"}, 502, 1},
		{"collision", "ok", 412, nil, 412, 1},
		{"valid", "ok", 200, []string{"fixture-id"}, 201, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := calls.Load()
			endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				_, _ = io.Copy(io.Discard, r.Body)
				if tc.status == 307 {
					w.Header().Set("Location", redirectTarget.URL)
				}
				for _, id := range tc.receipt {
					w.Header().Add("OC-FileId", id)
				}
				w.WriteHeader(tc.status)
			}))
			defer endpoint.Close()
			o := utils.AppendPlainToOpaque(nil, "created", "true")
			p := &gateway.FileUploadProtocol{Protocol: "simple", UploadEndpoint: endpoint.URL, Token: "synthetic-transfer-fixture"}
			reply := &gateway.InitiateFileUploadResponse{Status: &rpc.Status{Code: rpc.Code_CODE_OK}, Opaque: o, Protocols: []*gateway.FileUploadProtocol{p}}
			switch tc.mode {
			case "nil":
				reply = nil
			case "no-status":
				reply.Status = nil
			case "not-created":
				reply.Opaque = nil
			case "no-protocol":
				reply.Protocols = nil
			case "duplicate":
				reply.Protocols = append(reply.Protocols, p)
			case "relative":
				p.UploadEndpoint = "/relative"
			case "userinfo":
				p.UploadEndpoint = strings.Replace(endpoint.URL, "http://", "http://fixture@", 1)
			case "fragment":
				p.UploadEndpoint += "#fixture"
			}
			s := &svc{gatewaySelector: exclusiveGatewaySelector{client: responseGateway{response: reply}}, client: endpoint.Client()}
			req := httptest.NewRequest(http.MethodPut, "http://fixture.invalid/file", strings.NewReader("abc"))
			req.Header.Set("If-None-Match", "*")
			w := httptest.NewRecorder()
			s.handlePut(req.Context(), w, req, &provider.Reference{Path: "./file"}, zerolog.Nop())
			if w.Code != tc.want || calls.Load()-before != tc.sent || redirects.Load() != 0 {
				t.Fatalf("status=%d sent=%d redirects=%d", w.Code, calls.Load()-before, redirects.Load())
			}
		})
	}
}
