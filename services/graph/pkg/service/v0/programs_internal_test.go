// SPDX-License-Identifier: Apache-2.0

package svc

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	userpb "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	revactx "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/status"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/todo/pool"
	cs3mocks "github.com/opencloud-eu/reva/v3/tests/cs3mocks/mocks"
	"github.com/stretchr/testify/mock"
	"google.golang.org/grpc"

	"github.com/opencloud-eu/opencloud/pkg/log"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/config"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/identity/cache"
)

type oneGateway struct{ gateway.GatewayAPIClient }

func (g oneGateway) Next(...pool.Option) (gateway.GatewayAPIClient, error) {
	return g.GatewayAPIClient, nil
}

// Only whoever may let the programs in is told about them, and never a program.
func TestListPrograms(t *testing.T) {
	client := &cs3mocks.GatewayAPIClient{}
	client.On("GetUser", mock.Anything, mock.Anything).Return(func(ctx context.Context, in *userpb.GetUserRequest, _ ...grpc.CallOption) (*userpb.GetUserResponse, error) {
		id := in.GetUserId().GetOpaqueId()
		if id == "never-signed-in" {
			return &userpb.GetUserResponse{Status: status.NewNotFound(ctx, "no such user")}, nil
		}
		return &userpb.GetUserResponse{Status: status.NewOK(ctx), User: &userpb.User{Id: in.GetUserId(), DisplayName: "Name of " + id}}, nil
	})
	selector := oneGateway{client}
	known := []string{"backup", "never-signed-in", "laptop"}
	for name, c := range map[string]struct {
		programs  []string
		owner, me string
		want      []string
	}{
		"every owner":                {known, "", "alice", []string{"backup", "laptop"}},
		"the owner of the programs":  {known, "alice", "alice", []string{"backup", "laptop"}},
		"somebody else":              {known, "alice", "bob", nil},
		"a program":                  {known, "", "backup", nil},
		"a server without a program": {nil, "", "alice", nil},
	} {
		t.Run(name, func(t *testing.T) {
			g := Graph{BaseGraphService: BaseGraphService{logger: new(log.NopLogger()), config: &config.Config{ProgramAccounts: c.programs, ProgramOwner: c.owner},
				identityCache: cache.NewIdentityCache(cache.IdentityCacheWithGatewaySelector(selector))}}
			r := httptest.NewRequest(http.MethodGet, "/graph/v1beta1/me/drive/programs", nil)
			r = r.WithContext(revactx.ContextSetUser(r.Context(), &userpb.User{Id: &userpb.UserId{OpaqueId: c.me}}))
			w := httptest.NewRecorder()
			g.ListPrograms(w, r)
			var got struct {
				Value []struct{ ID, DisplayName string }
			}
			if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || w.Code != http.StatusOK || got.Value == nil {
				t.Fatalf("status %d, %v: %s", w.Code, err, w.Body)
			}
			var ids []string
			for _, p := range got.Value {
				ids = append(ids, p.ID)
				if p.DisplayName != "Name of "+p.ID {
					t.Errorf("%s is called %q", p.ID, p.DisplayName)
				}
			}
			if !slices.Equal(ids, c.want) {
				t.Fatalf("got %v, want %v", ids, c.want)
			}
		})
	}
	w := httptest.NewRecorder()
	(Graph{}).ListPrograms(w, httptest.NewRequest(http.MethodGet, "/", nil))
	if w.Code < 400 {
		t.Fatalf("nobody is signed in, and the answer is %d", w.Code)
	}
}
