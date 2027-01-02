// SPDX-License-Identifier: Apache-2.0
package cs3

import (
	"context"
	"testing"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	"github.com/libregraph/lico/identifier/backends"
	"github.com/libregraph/lico/identity"
	cmap "github.com/orcaman/concurrent-map"
)

var _ backends.Backend = (*CS3Backend)(nil)

func TestLookupRequiresBoundSubject(t *testing.T) {
	b := &CS3Backend{sessions: cmap.New()}
	session := "fixture-session"
	empty := ""
	b.sessions.Set(session, createSession(&user.User{Id: &user.UserId{OpaqueId: "fixture-user"}}))
	for _, tc := range []struct {
		name, id string
		session  *string
		want     bool
	}{
		{"matching", "fixture-user", &session, true},
		{"different subject", "other", &session, false},
		{"no session", "fixture-user", nil, false},
		{"empty session", "fixture-user", &empty, false},
		{"empty subject", "", &session, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result, err := b.GetUser(context.Background(), tc.id, tc.session, nil, &identity.LookupContext{NewGrant: true})
			if (err == nil) != tc.want {
				t.Fatalf("lookup: %v", err)
			}
			if tc.want && (result == nil || result.Subject() != tc.id) {
				t.Fatal("wrong subject")
			}
			if !tc.want && result != nil {
				t.Fatal("denied lookup returned user")
			}
		})
	}
	if err := b.DestroySession(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
	if !b.sessions.Has(session) {
		t.Fatal("nil logout affected valid session")
	}
}
