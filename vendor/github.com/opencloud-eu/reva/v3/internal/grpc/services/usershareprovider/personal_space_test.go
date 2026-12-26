// SPDX-License-Identifier: Apache-2.0

package usershareprovider

import (
	"testing"

	grouppb "github.com/cs3org/go-cs3apis/cs3/identity/group/v1beta1"
	userpb "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/opencloud-eu/reva/v3/pkg/conversions"
)

func person(id string) *provider.Grantee {
	return &provider.Grantee{Type: provider.GranteeType_GRANTEE_TYPE_USER, Id: &provider.Grantee_UserId{UserId: &userpb.UserId{OpaqueId: id}}}
}

// A whole personal space is open to the configured program accounts only, and never
// with the rights to manage it or to delete for good.
func TestPersonalSpaceMembers(t *testing.T) {
	group := &provider.Grantee{Type: provider.GranteeType_GRANTEE_TYPE_GROUP, Id: &provider.Grantee_GroupId{GroupId: &grouppb.GroupId{OpaqueId: "program"}}}
	editor, viewer := conversions.NewSpaceEditorRole().CS3ResourcePermissions(), conversions.NewSpaceViewerRole().CS3ResourcePermissions()
	purging := conversions.NewSpaceEditorRole().CS3ResourcePermissions()
	purging.PurgeRecycle = true
	inviting := conversions.NewSpaceEditorRole().CS3ResourcePermissions()
	inviting.AddGrant = true
	for name, c := range map[string]struct {
		programs []string
		who      *provider.Grantee
		p        *provider.ResourcePermissions
		ok       bool
	}{
		"program may edit":             {[]string{"program"}, person("program"), editor, true},
		"program may read":             {[]string{"program"}, person("program"), viewer, true},
		"nobody without configuration": {nil, person("program"), viewer, false},
		"another person":               {[]string{"program"}, person("somebody"), viewer, false},
		"no account":                   {[]string{""}, person(""), viewer, false},
		"a group of the same name":     {[]string{"program"}, group, viewer, false},
		"program as manager":           {[]string{"program"}, person("program"), conversions.NewManagerRole().CS3ResourcePermissions(), false},
		"program may invite":           {[]string{"program"}, person("program"), inviting, false},
		"program may purge":            {[]string{"program"}, person("program"), purging, false},
	} {
		t.Run(name, func(t *testing.T) {
			s := &service{programAccounts: c.programs}
			if reason := s.refusePersonalSpaceMember(c.who, c.p); (reason == "") != c.ok {
				t.Fatalf("answer %q", reason)
			}
		})
	}
}
