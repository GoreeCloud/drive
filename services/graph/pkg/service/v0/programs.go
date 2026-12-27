// SPDX-License-Identifier: Apache-2.0

package svc

import (
	"net/http"
	"slices"

	"github.com/go-chi/render"
	libregraph "github.com/opencloud-eu/libre-graph-api-go"
	revactx "github.com/opencloud-eu/reva/v3/pkg/ctx"

	"github.com/opencloud-eu/opencloud/services/graph/pkg/errorcode"
)

// ListPrograms names the program accounts which the signed-in person may let into the
// own personal space. For everybody else, and for the programs themselves, the list is
// empty. The share provider decides when somebody is let in; this only tells whom to
// offer. An account that nobody has signed in with yet is left out.
func (g Graph) ListPrograms(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	person, ok := revactx.ContextGetUser(ctx)
	if !ok {
		errorcode.GeneralException.Render(w, r, http.StatusInternalServerError, "user not in context")
		return
	}
	programs := []libregraph.Identity{}
	me := person.GetId().GetOpaqueId()
	if (g.config.ProgramOwner == "" || g.config.ProgramOwner == me) && !slices.Contains(g.config.ProgramAccounts, me) {
		for _, id := range g.config.ProgramAccounts {
			program, err := userIdToIdentity(ctx, g.identityCache, person.GetId().GetTenantId(), id)
			if err != nil {
				g.logger.Debug().Err(err).Str("account", id).Msg("a program account is not known yet")
				continue
			}
			programs = append(programs, program)
		}
	}
	render.Status(r, http.StatusOK)
	render.JSON(w, r, &ListResponse{Value: programs})
}
