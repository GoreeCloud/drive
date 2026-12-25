// SPDX-License-Identifier: Apache-2.0
package svc

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	types "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp"
	"github.com/opencloud-eu/reva/v3/pkg/utils"
)

const exclusiveFixtureBody = `{"item":{"name":"Café.txt","fileSize":3,"@microsoft.graph.conflictBehavior":"fail"}}`

func TestExclusiveSessionHeaderAdmission(t *testing.T) {
	for _, tc := range []struct {
		h    http.Header
		want bool
		bad  bool
	}{
		{http.Header{}, false, false},
		{http.Header{"If-None-Match": {"*"}}, true, false},
		{http.Header{"If-None-Match": {"*", "*"}}, false, true},
		{http.Header{"If-None-Match": {"*, *"}}, false, true},
		{http.Header{"If-None-Match": {""}}, false, true},
		{http.Header{"If-None-Match": {"\"v1\""}}, false, true},
		{http.Header{"If-None-Match": {"*"}, "If-Match": {"\"v1\""}}, false, true},
		{http.Header{"If-Unmodified-Since": {"yesterday"}}, false, true},
		{http.Header{"If-Range": {"\"v1\""}}, false, true},
	} {
		got, err := exclusiveSessionRequested(tc.h)
		if got != tc.want || (err != nil) != tc.bad {
			t.Fatalf("condition admission differs: %v", tc.h)
		}
	}
}

func TestExclusiveSessionBodyAdmission(t *testing.T) {
	for _, body := range []string{
		exclusiveFixtureBody,
		strings.Replace(exclusiveFixtureBody, "Café.txt", "Report 2026.txt", 1),
		strings.Replace(exclusiveFixtureBody, "fileSize\":3", "fileSize\":2147483648", 1),
	} {
		r := httptest.NewRequest(http.MethodPost, "/createUploadSession", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		name, size, err := parseExclusiveSession(r)
		if err != nil || name == "" || size < 1 {
			t.Fatalf("valid request rejected: %v", err)
		}
	}
	invalid := []string{
		"", "null", "[]", exclusiveFixtureBody + " {}", strings.Repeat(" ", 4097),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":3,"fileSize":4`, 1),
		strings.Replace(exclusiveFixtureBody, `"item":`, `"item":{},"item":`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"FileSize":3`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":3,"other":0`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":null`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":0`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":-1`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":2147483649`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":3e0`, 1),
		strings.Replace(exclusiveFixtureBody, `"fileSize":3`, `"fileSize":9223372036854775808`, 1),
		strings.Replace(exclusiveFixtureBody, `"fail"`, `"replace"`, 1),
		strings.Replace(exclusiveFixtureBody, `,"@microsoft.graph.conflictBehavior":"fail"`, "", 1),
		strings.Replace(exclusiveFixtureBody, "Café.txt", `\ud800.txt`, 1),
	}
	for _, name := range []string{"", ".", "..", "../file", "a/b", `a\\b`, "a%2fb", "CON.txt", "a.", " a", "a ", "Cafe\u0301.txt", "a\u202eb", "file-chunking-id-2-1", strings.Repeat("é", 128)} {
		// use the JSON string encoder through a literal replacement for normal names;
		// some names are deliberately invalid JSON escapes and still must fail.
		invalid = append(invalid, strings.Replace(exclusiveFixtureBody, "Café.txt", name, 1))
	}
	for _, body := range invalid {
		r := httptest.NewRequest(http.MethodPost, "/createUploadSession", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		if _, _, err := parseExclusiveSession(r); err == nil {
			t.Fatalf("invalid request accepted: %.120q", body)
		}
	}
	for _, key := range []string{"Upload-Checksum", "Upload-Length", "Upload-Offset", "Upload-Metadata", "Upload-Defer-Length", "Upload-Concat", "Tus-Resumable", "Content-Range", "Content-Encoding"} {
		r := httptest.NewRequest(http.MethodPost, "/createUploadSession", strings.NewReader(exclusiveFixtureBody))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set(key, "fixture")
		if _, _, err := parseExclusiveSession(r); err == nil {
			t.Fatalf("ignored transfer promise: %s", key)
		}
	}
	for _, target := range []string{"/createUploadSession", "/createUploadSession?x=1"} {
		r := httptest.NewRequest(http.MethodPost, target, strings.NewReader(exclusiveFixtureBody))
		if _, _, err := parseExclusiveSession(r); err == nil {
			t.Fatal("missing type accepted")
		}
		r.Header.Set("Content-Type", "application/json")
		r.Header.Add("Content-Type", "application/json")
		if _, _, err := parseExclusiveSession(r); err == nil {
			t.Fatal("duplicate type accepted")
		}
		r.Header.Del("Content-Type")
		r.Header.Set("Content-Type", "application/json")
		if target != "/createUploadSession" {
			if _, _, err := parseExclusiveSession(r); err == nil {
				t.Fatal("query accepted")
			}
		}
	}
}

func TestExclusiveParentIdentity(t *testing.T) {
	for _, node := range []string{"", "folder", "node-123"} {
		if !validExclusiveParent(&provider.ResourceId{StorageId: "storage", SpaceId: "space", OpaqueId: node}) {
			t.Fatal("valid parent rejected")
		}
	}
	for _, node := range []string{".", "..", "a/b", "a%2fb", "a!b", "a$b"} {
		if validExclusiveParent(&provider.ResourceId{StorageId: "storage", SpaceId: "space", OpaqueId: node}) {
			t.Fatal("invalid parent accepted")
		}
	}
	if validExclusiveParent(nil) || validExclusiveParent(&provider.ResourceId{SpaceId: "space"}) {
		t.Fatal("missing identity accepted")
	}
}

func TestExclusiveTusReceiptAdmission(t *testing.T) {
	base, _ := url.Parse("https://drive.example.test")
	ok := func() *gateway.InitiateFileUploadResponse {
		return &gateway.InitiateFileUploadResponse{
			Opaque: utils.AppendPlainToOpaque(nil, "created", "true"),
			Protocols: []*gateway.FileUploadProtocol{
				{Protocol: "simple", UploadEndpoint: "https://internal.example.test", Token: "unused"},
				{Protocol: "tus", UploadEndpoint: "https://drive.example.test/data", Token: "fixture.header.signature"},
			},
		}
	}
	if u, err := exclusiveTusURL(base, "", ok()); err != nil || u != "/data/fixture.header.signature" {
		t.Fatalf("valid receipt rejected: %v", err)
	}
	for _, endpoint := range []string{"http://drive.example.test/data", "https://other.test/data", "https://u@drive.example.test/data", "https://drive.example.test/data?x=1", "https://drive.example.test/data?", "https://drive.example.test/data#x", "https://drive.example.test/%64ata", "https://drive.example.test/data//", "/data", "https://drive.example.test/provider/tus/id"} {
		r := ok()
		r.Protocols[1].UploadEndpoint = endpoint
		if _, err := exclusiveTusURL(base, "", r); err == nil {
			t.Fatalf("unsafe endpoint admitted: %q", endpoint)
		}
	}
	for _, token := range []string{"", "x", "a.b.c/d", "a.b.c?x", "a.b.c\n", "a..b", strings.Repeat("a", 8193) + ".b.c"} {
		r := ok()
		r.Protocols[1].Token = token
		if _, err := exclusiveTusURL(base, "", r); err == nil {
			t.Fatal("invalid token admitted")
		}
	}
	for _, change := range []func(*gateway.InitiateFileUploadResponse){
		func(r *gateway.InitiateFileUploadResponse) { r.Opaque = nil },
		func(r *gateway.InitiateFileUploadResponse) {
			r.Opaque = &types.Opaque{Map: map[string]*types.OpaqueEntry{"created": nil}}
		},
		func(r *gateway.InitiateFileUploadResponse) {
			r.Opaque = utils.AppendPlainToOpaque(nil, "created", "false")
		},
		func(r *gateway.InitiateFileUploadResponse) { r.Protocols = r.Protocols[:1] },
		func(r *gateway.InitiateFileUploadResponse) { r.Protocols = append(r.Protocols, r.Protocols[1]) },
		func(r *gateway.InitiateFileUploadResponse) { r.Protocols = append(r.Protocols, nil) },
	} {
		r := ok()
		change(r)
		if _, err := exclusiveTusURL(base, "", r); err == nil {
			t.Fatal("invalid receipt admitted")
		}
	}
	if _, err := exclusiveTusURL(nil, "", ok()); err == nil {
		t.Fatal("missing public origin accepted")
	}
	if _, err := exclusiveTusURL(base, "", nil); err == nil {
		t.Fatal("missing receipt accepted")
	}
}

// The usual deployment: the storage exposes its data server to the proxy, and
// the CS3 gateway passes that internal endpoint on without a signature.
func TestExclusiveTusReceiptOfExposedDataServer(t *testing.T) {
	const secret, target = "synthetic-exposed-transfer", "http://localhost:9158/data/tus/00000000-0000-4000-8000-000000000001"
	base, _ := url.Parse("https://drive.example.test")
	receipt := func(endpoint string) *gateway.InitiateFileUploadResponse {
		return &gateway.InitiateFileUploadResponse{
			Opaque: utils.AppendPlainToOpaque(nil, "created", "true"),
			Protocols: []*gateway.FileUploadProtocol{
				{Protocol: "simple", UploadEndpoint: "http://localhost:9158/data/simple/00000000-0000-4000-8000-000000000001"},
				{Protocol: "tus", UploadEndpoint: endpoint},
			},
		}
	}
	got, err := exclusiveTusURL(base, secret, receipt(target))
	token, ok := strings.CutPrefix(got, "/data/")
	if err != nil || !ok || !exclusiveTokenSyntax.MatchString(token) || strings.Contains(got, "localhost") {
		t.Fatalf("exposed endpoint not signed: %v", err)
	}
	claims, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest(http.MethodPatch, "/data", nil))
	if err != nil || claims.Target != target || claims.Scope != rhttp.TransferTusUpload {
		t.Fatal("capability is not bound to the session")
	}
	if _, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest(http.MethodGet, "/data", nil)); err == nil {
		t.Fatal("upload capability grants reading")
	}
	if _, err := rhttp.VerifyTransfer(token, "other", httptest.NewRequest(http.MethodPatch, "/data", nil)); err == nil {
		t.Fatal("capability of another deployment accepted")
	}
	if _, err := exclusiveTusURL(base, "", receipt(target)); err == nil {
		t.Fatal("signed without a secret")
	}
	for _, endpoint := range []string{
		"", "/data/tus/00000000-0000-4000-8000-000000000001", "ftp://localhost/data/tus/00000000-0000-4000-8000-000000000001",
		"http://u@localhost:9158/data/tus/00000000-0000-4000-8000-000000000001", target + "?x=1", target + "?", target + "#x", target + "/x",
		"http://localhost:9158/data/simple/00000000-0000-4000-8000-000000000001", "http://localhost:9158/data/tus/../x",
		"http://localhost:9158/data/tus/%30000000-0000-4000-8000-000000000001", "http://localhost:9158/data/tus/session", "http://localhost:9158/data/tus/",
	} {
		if _, err := exclusiveTusURL(base, secret, receipt(endpoint)); err == nil {
			t.Fatalf("signed an unexpected target: %q", endpoint)
		}
	}
}
