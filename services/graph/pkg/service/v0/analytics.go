// SPDX-License-Identifier: Apache-2.0

package svc

import (
	"cmp"
	"context"
	"errors"
	"net/http"
	"path"
	"slices"
	"strings"
	"sync"
	"time"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	userpb "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/go-chi/render"
	revactx "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/storagespace"

	"github.com/opencloud-eu/opencloud/services/graph/pkg/errorcode"
)

// Limits for counting. What is beyond them is left out, and the answer says so.
const (
	analyticsAtOnce   = 2
	analyticsMaxFiles = 500_000
	analyticsMaxTime  = 10 * time.Minute
	analyticsFresh    = 15 * time.Minute
	analyticsKept     = time.Hour
	analyticsLargest  = 50
	analyticsTwice    = 100
	analyticsCopies   = 20
	analyticsEnds     = 300

	// The only property that counting needs besides the usual facts.
	checksumsKey = "http://owncloud.org/ns/checksums"
)

type (
	analyticsItem struct {
		ID       string `json:"id"`
		Name     string `json:"name"`
		Path     string `json:"path"`
		Size     uint64 `json:"size"`
		Modified string `json:"modified,omitempty"`
	}
	analyticsEnd struct {
		End   string `json:"end"`
		Files int    `json:"files"`
		Bytes uint64 `json:"bytes"`
	}
	analyticsGroup struct {
		Size   uint64          `json:"size"`
		Copies int             `json:"copies"`
		Items  []analyticsItem `json:"items"`
	}
	// analytics tells how the own files use the space. It holds names, so it is given to
	// their owner only and never written anywhere.
	analytics struct {
		State      string           `json:"state"`
		At         time.Time        `json:"at"`
		Files      int              `json:"files"`
		Folders    int              `json:"folders"`
		Bytes      uint64           `json:"bytes"`
		Incomplete bool             `json:"incomplete"`
		Ends       []analyticsEnd   `json:"ends"`
		Largest    []analyticsItem  `json:"largest"`
		Repeated   int              `json:"repeated"`
		Spare      uint64           `json:"spare"`
		Groups     []analyticsGroup `json:"groups"`
	}
	analyticsRun struct {
		etag   string
		at     time.Time
		done   bool
		result *analytics
	}
	// analyticsKeeper remembers the last answer of each person for a while. Counting many
	// files takes longer than a request should.
	analyticsKeeper struct {
		mu    sync.Mutex
		runs  map[string]*analyticsRun
		slots chan struct{}
	}
)

func newAnalyticsKeeper() *analyticsKeeper {
	return &analyticsKeeper{runs: map[string]*analyticsRun{}, slots: make(chan struct{}, analyticsAtOnce)}
}

// answer returns what is known. Where nothing fresh is known, it starts counting and
// returns nil. A failed count is forgotten, so that the next request starts another one.
func (k *analyticsKeeper) answer(id, etag string, now time.Time, count func() (*analytics, error)) *analytics {
	k.mu.Lock()
	defer k.mu.Unlock()
	for other, run := range k.runs {
		if run.done && now.Sub(run.at) > analyticsKept {
			delete(k.runs, other)
		}
	}
	if run := k.runs[id]; run != nil {
		if !run.done {
			return nil
		}
		if run.etag == etag || now.Sub(run.at) < analyticsFresh {
			return run.result
		}
	}
	run := &analyticsRun{etag: etag, at: now}
	k.runs[id] = run
	go func() {
		k.slots <- struct{}{}
		result, err := count()
		<-k.slots
		k.mu.Lock()
		defer k.mu.Unlock()
		if err != nil {
			delete(k.runs, id)
			return
		}
		run.done, run.result, run.at = true, result, result.At
	}()
	return nil
}

// GetAnalytics tells the signed-in person how the own personal space is used. It answers
// 202 while it counts; the client asks again.
func (g Graph) GetAnalytics(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	person, ok := revactx.ContextGetUser(ctx)
	if !ok {
		errorcode.GeneralException.Render(w, r, http.StatusInternalServerError, "user not in context")
		return
	}
	client, err := g.gatewaySelector.Next()
	if err != nil {
		g.logger.Error().Err(err).Msg("could not select a gateway")
		errorcode.ServiceNotAvailable.Render(w, r, http.StatusServiceUnavailable, "could not count the files")
		return
	}
	root, etag, err := ownRoot(ctx, client, person.GetId())
	if err != nil {
		g.logger.Debug().Err(err).Msg("could not find the personal space")
		errorcode.ItemNotFound.Render(w, r, http.StatusNotFound, "no personal space")
		return
	}
	result := g.analytics.answer(person.GetId().GetOpaqueId(), etag, time.Now(), func() (*analytics, error) {
		// The person may leave the page meanwhile.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), analyticsMaxTime)
		defer cancel()
		result, err := countFiles(ctx, client, root)
		if err != nil {
			g.logger.Error().Err(err).Msg("could not count the files")
		}
		return result, err
	})
	w.Header().Set("Cache-Control", "no-store")
	if result == nil {
		render.Status(r, http.StatusAccepted)
		render.JSON(w, r, map[string]string{"state": "counting"})
		return
	}
	render.Status(r, http.StatusOK)
	render.JSON(w, r, result)
}

// ownRoot finds the root of the personal space which belongs to this person. Spaces that
// others let this person into do not count.
func ownRoot(ctx context.Context, client gateway.GatewayAPIClient, me *userpb.UserId) (*provider.ResourceId, string, error) {
	res, err := client.ListStorageSpaces(ctx, &provider.ListStorageSpacesRequest{Filters: []*provider.ListStorageSpacesRequest_Filter{
		{Type: provider.ListStorageSpacesRequest_Filter_TYPE_SPACE_TYPE, Term: &provider.ListStorageSpacesRequest_Filter_SpaceType{SpaceType: "personal"}},
		{Type: provider.ListStorageSpacesRequest_Filter_TYPE_USER, Term: &provider.ListStorageSpacesRequest_Filter_User{User: me}},
	}})
	if err != nil {
		return nil, "", err
	}
	if res.GetStatus().GetCode() != rpc.Code_CODE_OK {
		return nil, "", errors.New(res.GetStatus().GetMessage())
	}
	for _, space := range res.GetStorageSpaces() {
		if space.GetSpaceType() != "personal" || me.GetOpaqueId() == "" || space.GetOwner().GetId().GetOpaqueId() != me.GetOpaqueId() {
			continue
		}
		stat, err := client.Stat(ctx, &provider.StatRequest{Ref: &provider.Reference{ResourceId: space.GetRoot(), Path: "."}})
		if err != nil {
			return nil, "", err
		}
		if stat.GetStatus().GetCode() != rpc.Code_CODE_OK {
			return nil, "", errors.New(stat.GetStatus().GetMessage())
		}
		return space.GetRoot(), stat.GetInfo().GetEtag(), nil
	}
	return nil, "", errors.New("there is none")
}

// countFiles looks at everything below root. A folder that cannot be read is left out.
func countFiles(ctx context.Context, client gateway.GatewayAPIClient, root *provider.ResourceId) (*analytics, error) {
	type folder struct {
		id   *provider.ResourceId
		path string
	}
	type same struct {
		size uint64
		sum  string
	}
	result := &analytics{State: "done", Ends: []analyticsEnd{}, Largest: []analyticsItem{}, Groups: []analyticsGroup{}}
	ends, seen := map[string]*analyticsEnd{}, map[same]*analyticsGroup{}
	bySize := func(a, b analyticsItem) int {
		return cmp.Or(cmp.Compare(b.Size, a.Size), cmp.Compare(a.Path, b.Path), cmp.Compare(a.Name, b.Name))
	}
	for left := []folder{{root, ""}}; len(left) > 0; {
		here := left[len(left)-1]
		left = left[:len(left)-1]
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		res, err := client.ListContainer(ctx, &provider.ListContainerRequest{Ref: &provider.Reference{ResourceId: here.id, Path: "."}, ArbitraryMetadataKeys: []string{checksumsKey}})
		if err != nil || res.GetStatus().GetCode() != rpc.Code_CODE_OK {
			if here.path == "" {
				return nil, errors.Join(errors.New("could not read the top folder"), err)
			}
			result.Incomplete = true
			continue
		}
		for _, info := range res.GetInfos() {
			name := path.Base(cmp.Or(info.GetName(), info.GetPath()))
			if info.GetType() == provider.ResourceType_RESOURCE_TYPE_CONTAINER {
				result.Folders++
				left = append(left, folder{info.GetId(), path.Join(here.path, name)})
				continue
			}
			if info.GetType() != provider.ResourceType_RESOURCE_TYPE_FILE {
				continue
			}
			if result.Files == analyticsMaxFiles {
				result.Incomplete = true
				left = nil
				break
			}
			item := analyticsItem{ID: storagespace.FormatResourceID(info.GetId()), Name: name, Path: here.path, Size: info.GetSize()}
			if m := info.GetMtime(); m != nil {
				item.Modified = time.Unix(int64(m.GetSeconds()), 0).UTC().Format(time.RFC3339)
			}
			result.Files++
			result.Bytes += item.Size

			end := strings.ToLower(strings.TrimPrefix(path.Ext(name), "."))
			if len(end) > 16 || strings.HasPrefix(name, ".") && strings.Count(name, ".") == 1 || ends[end] == nil && len(ends) >= analyticsEnds {
				end = ""
			}
			if ends[end] == nil {
				ends[end] = &analyticsEnd{End: end}
			}
			ends[end].Files++
			ends[end].Bytes += item.Size

			if len(result.Largest) < 2*analyticsLargest {
				result.Largest = append(result.Largest, item)
			}
			if len(result.Largest) == 2*analyticsLargest {
				slices.SortFunc(result.Largest, bySize)
				result.Largest = result.Largest[:analyticsLargest]
			}

			if sum := info.GetChecksum().GetSum(); sum != "" && item.Size > 0 {
				key := same{item.Size, info.GetChecksum().GetType().String() + sum}
				group := seen[key]
				if group == nil {
					group = &analyticsGroup{Size: item.Size}
					seen[key] = group
				}
				group.Copies++
				if len(group.Items) < analyticsCopies {
					group.Items = append(group.Items, item)
				}
			}
		}
	}
	slices.SortFunc(result.Largest, bySize)
	result.Largest = result.Largest[:min(len(result.Largest), analyticsLargest)]
	for _, end := range ends {
		result.Ends = append(result.Ends, *end)
	}
	slices.SortFunc(result.Ends, func(a, b analyticsEnd) int {
		return cmp.Or(cmp.Compare(b.Bytes, a.Bytes), cmp.Compare(a.End, b.End))
	})
	for _, group := range seen {
		if group.Copies < 2 {
			continue
		}
		result.Repeated++
		result.Spare += group.Size * uint64(group.Copies-1)
		slices.SortFunc(group.Items, bySize)
		result.Groups = append(result.Groups, *group)
	}
	slices.SortFunc(result.Groups, func(a, b analyticsGroup) int {
		return cmp.Or(cmp.Compare(b.Size*uint64(b.Copies-1), a.Size*uint64(a.Copies-1)), bySize(a.Items[0], b.Items[0]))
	})
	result.Groups = result.Groups[:min(len(result.Groups), analyticsTwice)]
	result.At = time.Now().UTC()
	return result, nil
}
