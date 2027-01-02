// SPDX-License-Identifier: Apache-2.0
package guardedmove

import (
	"strings"
	"testing"

	"github.com/opencloud-eu/reva/v3/pkg/storage"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestReceiptRejectsDifferentContent(t *testing.T) {
	c := storage.GuardedMoveCondition{SourceID: "fixture", IfMatch: "\"reviewed\"", SHA256: strings.Repeat("a", 64)}
	good := storage.GuardedMoveReceipt{SourceID: c.SourceID, ETag: "\"committed\"", SHA256: c.SHA256}
	res, err := EncodeReceipt(c, good)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := CheckReceipt(res, c); err != nil || got != good {
		t.Fatalf("receipt: %v", err)
	}
	bad := good
	bad.SHA256 = strings.Repeat("b", 64)
	if _, err := EncodeReceipt(c, bad); status.Code(err) != codes.DataLoss {
		t.Fatal("changed digest accepted by encoder")
	}
	res.Opaque.Map[SHA256Key].Value = []byte(bad.SHA256)
	if _, err := CheckReceipt(res, c); status.Code(err) != codes.DataLoss {
		t.Fatal("changed digest accepted by decoder")
	}
	delete(res.Opaque.Map, SHA256Key)
	if _, err := CheckReceipt(res, c); status.Code(err) != codes.DataLoss {
		t.Fatal("missing digest accepted")
	}
}
