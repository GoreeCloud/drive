// SPDX-License-Identifier: Apache-2.0

package drivecompat

import (
	"testing"

	"github.com/libregraph/idm/pkg/ldappassword"
)

// Synthetic fixture only. This does not exercise a deployed LDAP service.
func TestArgon2PasswordCompatibility(t *testing.T) {
	const password = "synthetic-development-fixture-only"
	hash, err := ldappassword.Hash(password, "{ARGON2}")
	if err != nil {
		t.Fatal(err)
	}
	match, err := ldappassword.Validate(password, hash)
	if err != nil || !match {
		t.Fatal("valid synthetic password rejected", err)
	}
	if match, _ := ldappassword.Validate("different-synthetic-fixture", hash); match {
		t.Fatal("wrong synthetic password accepted")
	}
}
