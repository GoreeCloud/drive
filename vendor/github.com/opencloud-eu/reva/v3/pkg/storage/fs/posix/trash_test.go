// SPDX-License-Identifier: Apache-2.0
package posix

import (
	"context"
	"testing"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/google/uuid"
	"github.com/opencloud-eu/reva/v3/pkg/conversions"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
)

// A member who may see and restore the trash must not be able to empty it.
func TestEmptyTrashNeedsTheRightToPurge(t *testing.T) {
	owner, f, space, _ := exclusivePosixFixture(t)
	root := &provider.Reference{ResourceId: &provider.ResourceId{StorageId: "fixture", SpaceId: space, OpaqueId: space}}
	folder := &provider.Reference{ResourceId: root.GetResourceId(), Path: "folder"}
	if _, err := f.CreateDir(owner, folder); err != nil {
		t.Fatal(err)
	}
	if _, err := f.Delete(owner, folder); err != nil {
		t.Fatal(err)
	}
	member := &user.UserId{OpaqueId: uuid.NewString(), Type: user.UserType_USER_TYPE_PRIMARY}
	if err := f.AddGrant(owner, root, &provider.Grant{
		Grantee:     &provider.Grantee{Type: provider.GranteeType_GRANTEE_TYPE_USER, Id: &provider.Grantee_UserId{UserId: member}},
		Permissions: conversions.NewSpaceEditorRole().CS3ResourcePermissions(),
	}); err != nil {
		t.Fatal(err)
	}
	ctx := ctxpkg.ContextSetUser(context.Background(), &user.User{Id: member, Username: "member"})
	trash := func(ctx context.Context, want int) string {
		t.Helper()
		items, err := f.ListRecycle(ctx, root, "", "")
		if err != nil || len(items) != want {
			t.Fatalf("%d items in the trash, want %d: %v", len(items), want, err)
		}
		if want == 0 {
			return ""
		}
		return items[0].GetKey()
	}
	key := trash(ctx, 1)
	if err := f.EmptyRecycle(ctx, root); err == nil {
		t.Fatal("a member emptied the trash")
	} else if _, ok := err.(errtypes.IsPermissionDenied); !ok {
		t.Fatalf("emptying was refused with %v", err)
	}
	if err := f.PurgeRecycleItem(ctx, root, key, ""); err == nil {
		t.Fatal("a member deleted an item for good")
	}
	trash(owner, 1)
	if err := f.EmptyRecycle(owner, root); err != nil {
		t.Fatal(err)
	}
	trash(owner, 0)
}
