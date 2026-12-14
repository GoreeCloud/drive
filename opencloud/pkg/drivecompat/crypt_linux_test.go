// SPDX-License-Identifier: Apache-2.0
//go:build linux && cgo && !disable_crypt

package drivecompat

import (
	"testing"

	gocrypt "github.com/amoghe/go-crypt"
	"github.com/libregraph/idm/pkg/ldappassword"
)

// Compatibility with retained imports only; not a recommendation to create
// or migrate real credentials to the legacy scheme.
func TestNativeCryptCompatibility(t *testing.T) {
	const password = "synthetic-development-fixture-only"
	hash, err := gocrypt.Crypt(password, "$6$drivefixture$")
	if err != nil {
		t.Fatal(err)
	}
	match, err := ldappassword.Validate(password, "{CRYPT}"+hash)
	if err != nil || !match {
		t.Fatal("synthetic legacy fixture rejected", err)
	}
	if match, _ := ldappassword.Validate("different-synthetic-fixture", "{CRYPT}"+hash); match {
		t.Fatal("wrong synthetic password accepted")
	}
}
