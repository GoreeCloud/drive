// SPDX-License-Identifier: Apache-2.0
package gateway

import (
	"context"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/opencloud-eu/reva/v3/pkg/rhttp"
)

func TestTransferGatewaySigner(t *testing.T) {
	const secret = "synthetic-metadata-signer"
	const target = "https://storage.invalid/data/fixture"
	s := &svc{c: &config{TransferSharedSecret: secret}}
	for _, tc := range []struct{ scope, method, denied string }{
		{rhttp.TransferRead, "GET", "PUT"},
		{rhttp.TransferSimpleUpload, "PUT", "GET"},
		{rhttp.TransferTusUpload, "PATCH", "GET"},
	} {
		token, err := s.sign(context.Background(), target, time.Now().Add(time.Minute).Unix(), tc.scope)
		if err != nil {
			t.Fatal(err)
		}
		claims, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest(tc.method, "/data", nil))
		if err != nil || claims.Target != target || claims.Scope != tc.scope {
			t.Fatal("signed receipt mismatch")
		}
		if _, err := rhttp.VerifyTransfer(token, secret, httptest.NewRequest(tc.denied, "/data", nil)); err == nil {
			t.Fatal("incorrect scope admitted")
		}
	}
	if _, err := s.sign(context.Background(), target, time.Now().Add(time.Minute).Unix(), ""); err == nil {
		t.Fatal("unscoped issuance")
	}
}
