// SPDX-License-Identifier: Apache-2.0
package upload

import (
	"context"
	"net/http/httptest"
	"net/url"
	"path"
	"testing"

	"github.com/opencloud-eu/reva/v3/pkg/rhttp"
	"github.com/rs/zerolog"
)

func TestTransferPostprocessingURLReadScope(t *testing.T) {
	const secret = "synthetic-postprocessing-signer"
	log := zerolog.Nop()
	store := NewFileStore(t.TempDir(), TokenOptions{DownloadEndpoint: "https://storage.invalid/data", DataGatewayEndpoint: "https://drive.invalid/data", TransferSharedSecret: secret, TransferExpires: 60}, &log)
	ctx := context.Background()
	session := store.New(ctx)
	raw, err := session.URL(ctx)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host != "drive.invalid" {
		t.Fatal("incorrect gateway endpoint")
	}
	token := path.Base(u.Path)
	claims, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest("GET", "/data", nil))
	if err != nil || claims.Target != "https://storage.invalid/data/tus/"+session.ID() || claims.Scope != rhttp.TransferRead {
		t.Fatal("incorrect staged download scope")
	}
	for _, method := range []string{"PATCH", "DELETE", "PUT", "POST"} {
		if _, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest(method, "/data", nil)); err == nil {
			t.Fatal("staged read capability grants mutation")
		}
	}
}
