package svc_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"time"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	userpb "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	link "github.com/cs3org/go-cs3apis/cs3/sharing/link/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	typesv1beta1 "github.com/cs3org/go-cs3apis/cs3/types/v1beta1"
	"github.com/go-chi/chi/v5"
	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	libregraph "github.com/opencloud-eu/libre-graph-api-go"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/mock"
	"google.golang.org/grpc"

	revactx "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/status"
	"github.com/opencloud-eu/reva/v3/pkg/rgrpc/todo/pool"
	"github.com/opencloud-eu/reva/v3/pkg/utils"
	cs3mocks "github.com/opencloud-eu/reva/v3/tests/cs3mocks/mocks"

	"github.com/opencloud-eu/opencloud/pkg/log"
	"github.com/opencloud-eu/opencloud/pkg/shared"
	"github.com/opencloud-eu/opencloud/services/graph/mocks"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/config"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/config/defaults"
	identitymocks "github.com/opencloud-eu/opencloud/services/graph/pkg/identity/mocks"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/metrics"
	service "github.com/opencloud-eu/opencloud/services/graph/pkg/service/v0"
	"github.com/opencloud-eu/opencloud/services/graph/pkg/unifiedrole"
)

type itemsList struct {
	Value []*libregraph.DriveItem
}

var _ = Describe("Driveitems", func() {
	var (
		svc             service.Service
		ctx             context.Context
		cfg             *config.Config
		gatewayClient   *cs3mocks.GatewayAPIClient
		gatewaySelector pool.Selectable[gateway.GatewayAPIClient]
		eventsPublisher mocks.Publisher
		identityBackend *identitymocks.Backend

		rr *httptest.ResponseRecorder

		newGroup *libregraph.Group

		currentUser = &userpb.User{
			Id: &userpb.UserId{
				OpaqueId: "user",
			},
		}
	)

	BeforeEach(func() {
		eventsPublisher.On("Publish", mock.Anything, mock.Anything, mock.Anything).Return(nil)

		pool.RemoveSelector("GatewaySelector" + "eu.opencloud.api.gateway")
		gatewayClient = &cs3mocks.GatewayAPIClient{}
		gatewaySelector = pool.GetSelector[gateway.GatewayAPIClient](
			"GatewaySelector",
			"eu.opencloud.api.gateway",
			func(cc grpc.ClientConnInterface) gateway.GatewayAPIClient {
				return gatewayClient
			},
		)

		logger := log.NewLogger()
		identityBackend = &identitymocks.Backend{}
		metrics, _ := metrics.New(prometheus.NewRegistry(), &logger, func([]string) (string, string) { return "", "" })
		newGroup = libregraph.NewGroup()
		newGroup.SetMembersodataBind([]string{"/users/user1"})
		newGroup.SetId("group1")

		rr = httptest.NewRecorder()
		ctx = context.Background()

		cfg = defaults.FullDefaultConfig()
		cfg.Identity.LDAP.CACert = "" // skip the startup checks, we don't use LDAP at all in this tests
		cfg.TokenManager.JWTSecret = "loremipsum"
		cfg.Commons = &shared.Commons{}
		cfg.GRPCClientTLS = &shared.GRPCClientTLS{}

		var err error
		svc, err = service.NewService(
			service.Config(cfg),
			service.Metrics(metrics),
			service.WithGatewaySelector(gatewaySelector),
			service.EventsPublisher(&eventsPublisher),
			service.WithIdentityBackend(identityBackend),
		)
		Expect(err).ToNot(HaveOccurred())
	})

	Describe("ExclusiveCreateUploadSession", func() {
		const body = `{"item":{"name":"Fixture.txt","fileSize":3,"@microsoft.graph.conflictBehavior":"fail"}}`
		makeRequest := func(drive, parent, payload string, authenticated, exclusive bool) *http.Request {
			r := httptest.NewRequest(http.MethodPost, "/graph/v1.0/drives/"+drive+"/items/"+parent+"/createUploadSession", strings.NewReader(payload))
			r.Header.Set("Content-Type", "application/json")
			if exclusive {
				r.Header.Set("If-None-Match", "*")
			}
			route := chi.NewRouteContext()
			route.URLParams.Add("driveID", drive)
			route.URLParams.Add("driveItemID", parent)
			requestContext := ctx
			if authenticated {
				requestContext = revactx.ContextSetUser(ctx, currentUser)
			}
			return r.WithContext(context.WithValue(requestContext, chi.RouteCtxKey, route))
		}
		receipt := func() *gateway.InitiateFileUploadResponse {
			return &gateway.InitiateFileUploadResponse{
				Status: status.NewOK(ctx),
				Opaque: utils.AppendPlainToOpaque(nil, "created", "true"),
				Protocols: []*gateway.FileUploadProtocol{
					{Protocol: "simple", UploadEndpoint: "https://internal.example.test", Token: "simple.fixture.secret"},
					{Protocol: "tus", UploadEndpoint: "https://localhost:9200/data", Token: "tus.fixture.signature"},
				},
			}
		}
		expectedRequest := func(node string) interface{} {
			return mock.MatchedBy(func(r *provider.InitiateFileUploadRequest) bool {
				return r.GetIfNotExist() && r.GetRef().GetResourceId().GetStorageId() == "storageid" &&
					r.GetRef().GetResourceId().GetSpaceId() == "spaceid" &&
					r.GetRef().GetResourceId().GetOpaqueId() == node &&
					r.GetRef().GetPath() == "./Fixture.txt" &&
					utils.ReadPlainFromOpaque(r.GetOpaque(), "Upload-Length") == "3"
			})
		}
		for _, node := range []string{"", "folder"} {
			node := node
			It("passes create-only intent and returns only a same-origin TUS receipt for parent "+node, func() {
				parent := "storageid$spaceid"
				if node != "" {
					parent += "!" + node
				}
				gatewayClient.On("InitiateFileUpload", mock.Anything, expectedRequest(node)).Return(receipt(), nil).Once()
				svc.CreateUploadSession(rr, makeRequest("storageid$spaceid", parent, body, true, true))
				Expect(rr.Code).To(Equal(http.StatusOK))
				Expect(rr.Header().Get("Cache-Control")).To(Equal("no-store"))
				var got map[string]any
				Expect(json.Unmarshal(rr.Body.Bytes(), &got)).To(Succeed())
				Expect(got).To(Equal(map[string]any{"uploadUrl": "/data/tus.fixture.signature", "protocol": "tus", "uploadLength": float64(3)}))
				Expect(rr.Body.String()).NotTo(ContainSubstring("simple.fixture.secret"))
				Expect(rr.Body.String()).NotTo(ContainSubstring("internal.example.test"))
				gatewayClient.AssertExpectations(GinkgoT())
			})
		}
		It("rejects missing authentication before contacting storage", func() {
			svc.CreateUploadSession(rr, makeRequest("storageid$spaceid", "storageid$spaceid!folder", body, false, true))
			Expect(rr.Code).To(Equal(http.StatusUnauthorized))
			gatewayClient.AssertNotCalled(GinkgoT(), "InitiateFileUpload", mock.Anything, mock.Anything)
		})
		It("refuses explicit fail without the exclusive header before storage", func() {
			svc.CreateUploadSession(rr, makeRequest("storageid$spaceid", "storageid$spaceid!folder", body, true, false))
			Expect(rr.Code).To(Equal(http.StatusBadRequest))
			gatewayClient.AssertNotCalled(GinkgoT(), "InitiateFileUpload", mock.Anything, mock.Anything)
		})
		It("rejects foreign spaces, invalid names, and drive item aliases before storage", func() {
			for _, tc := range []struct {
				drive, parent, body string
				status              int
			}{
				{"storageid$spaceid", "other$spaceid!folder", body, 404},
				{"storageid$spaceid", "storageid$other!folder", body, 404},
				{"storageid$spaceid!alias", "storageid$spaceid!folder", body, 400},
				{"storageid$spaceid", "storageid$spaceid!folder", strings.Replace(body, "Fixture.txt", "../escape", 1), 400},
				{"storageid$spaceid", "storageid$spaceid!folder", strings.Replace(body, "Fixture.txt", "file-chunking-id-2-1", 1), 400},
			} {
				out := httptest.NewRecorder()
				svc.CreateUploadSession(out, makeRequest(tc.drive, tc.parent, tc.body, true, true))
				Expect(out.Code).To(Equal(tc.status))
			}
			gatewayClient.AssertNotCalled(GinkgoT(), "InitiateFileUpload", mock.Anything, mock.Anything)
		})
		for _, tc := range []struct {
			code rpc.Code
			want int
		}{
			{rpc.Code_CODE_ALREADY_EXISTS, 412}, {rpc.Code_CODE_ABORTED, 412}, {rpc.Code_CODE_FAILED_PRECONDITION, 412},
			{rpc.Code_CODE_PERMISSION_DENIED, 404}, {rpc.Code_CODE_NOT_FOUND, 404}, {rpc.Code_CODE_UNAUTHENTICATED, 401},
			{rpc.Code_CODE_UNIMPLEMENTED, 501}, {rpc.Code_CODE_INVALID_ARGUMENT, 400}, {rpc.Code_CODE_INSUFFICIENT_STORAGE, 507},
			{rpc.Code_CODE_INTERNAL, 502},
		} {
			tc := tc
			It("maps storage status without leaking private error data: "+tc.code.String(), func() {
				res := receipt()
				res.Status = &rpc.Status{Code: tc.code, Message: "fixture private details"}
				gatewayClient.On("InitiateFileUpload", mock.Anything, expectedRequest("folder")).Return(res, nil).Once()
				svc.CreateUploadSession(rr, makeRequest("storageid$spaceid", "storageid$spaceid!folder", body, true, true))
				Expect(rr.Code).To(Equal(tc.want))
				Expect(rr.Header().Get("Cache-Control")).To(Equal("no-store"))
				Expect(rr.Body.String()).NotTo(ContainSubstring("fixture private details"))
				Expect(rr.Body.String()).NotTo(ContainSubstring("tus.fixture.signature"))
				gatewayClient.AssertExpectations(GinkgoT())
			})
		}
		for _, kind := range []string{"missing created", "duplicate TUS", "wrong origin", "nil status", "nil response", "RPC error"} {
			kind := kind
			It("refuses uncertain receipt without retry: "+kind, func() {
				res := receipt()
				var err error
				switch kind {
				case "missing created":
					res.Opaque = nil
				case "duplicate TUS":
					res.Protocols = append(res.Protocols, res.Protocols[1])
				case "wrong origin":
					res.Protocols[1].UploadEndpoint = "https://elsewhere.test/data"
				case "nil status":
					res.Status = nil
				case "nil response":
					res = nil
				case "RPC error":
					err = errors.New("fixture private details")
				}
				gatewayClient.On("InitiateFileUpload", mock.Anything, expectedRequest("folder")).Return(res, err).Once()
				svc.CreateUploadSession(rr, makeRequest("storageid$spaceid", "storageid$spaceid!folder", body, true, true))
				Expect(rr.Code).To(Equal(http.StatusBadGateway))
				Expect(rr.Body.String()).NotTo(ContainSubstring("fixture private details"))
				Expect(rr.Body.String()).NotTo(ContainSubstring("tus.fixture.signature"))
				gatewayClient.AssertNumberOfCalls(GinkgoT(), "InitiateFileUpload", 1)
			})
		}
		It("retains the old unconditional response contract for requests without conditions", func() {
			gatewayClient.On("InitiateFileUpload", mock.Anything, mock.MatchedBy(func(r *provider.InitiateFileUploadRequest) bool {
				return !r.GetIfNotExist() && r.GetRef().GetPath() == "./Fixture.txt"
			})).Return(receipt(), nil).Once()
			svc.CreateUploadSession(rr, makeRequest("storageid$spaceid", "storageid$spaceid!folder", `{"item":{"name":"Fixture.txt","fileSize":3}}`, true, false))
			Expect(rr.Code).To(Equal(http.StatusOK))
			var got map[string]any
			Expect(json.Unmarshal(rr.Body.Bytes(), &got)).To(Succeed())
			Expect(got["UploadURL"]).To(Equal("https://internal.example.test/simple.fixture.secret"))
			Expect(got).To(HaveKey("CS3Protocols"))
			gatewayClient.AssertExpectations(GinkgoT())
		})
	})

	Describe("GetRootDriveChildren", func() {
		It("handles ListStorageSpaces not found", func() {
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status: status.NewNotFound(ctx, "not found"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusNotFound))
		})

		It("handles ListStorageSpaces error", func() {
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status: status.NewInternal(ctx, "internal error"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusInternalServerError))
		})

		It("handles ListContainer not found", func() {
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status:        status.NewOK(ctx),
				StorageSpaces: []*provider.StorageSpace{{Owner: currentUser, Root: &provider.ResourceId{}}},
			}, nil)
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewNotFound(ctx, "not found"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusNotFound))
		})

		It("handles ListContainer permission denied as not found", func() {
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status:        status.NewOK(ctx),
				StorageSpaces: []*provider.StorageSpace{{Owner: currentUser, Root: &provider.ResourceId{}}},
			}, nil)
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewPermissionDenied(ctx, errors.New("denied"), "denied"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusNotFound))
		})

		It("handles ListContainer error", func() {
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status:        status.NewOK(ctx),
				StorageSpaces: []*provider.StorageSpace{{Owner: currentUser, Root: &provider.ResourceId{}}},
			}, nil)
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewInternal(ctx, "internal"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusInternalServerError))
		})

		It("succeeds", func() {
			mtime := time.Now()
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status:        status.NewOK(ctx),
				StorageSpaces: []*provider.StorageSpace{{Owner: currentUser, Root: &provider.ResourceId{}}},
			}, nil)
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewOK(ctx),
				Infos: []*provider.ResourceInfo{
					{
						Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
						Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
						Etag:  "etag",
						Mtime: utils.TimeToTS(mtime),
					},
				},
			}, nil)
			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusOK))
			data, err := io.ReadAll(rr.Body)
			Expect(err).ToNot(HaveOccurred())

			res := itemsList{}

			err = json.Unmarshal(data, &res)
			Expect(err).ToNot(HaveOccurred())

			Expect(len(res.Value)).To(Equal(1))
			Expect(res.Value[0].GetLastModifiedDateTime().Equal(mtime)).To(BeTrue())
			Expect(res.Value[0].GetETag()).To(Equal("etag"))
			Expect(res.Value[0].GetId()).To(Equal("storageid$spaceid!opaqueid"))
			Expect(res.Value[0].LibreGraphPermissionsActionsAllowedValues).To(BeNil())
		})

		It("returns the thumbnails when requested via $expand", func() {
			cfg.Commons.OpenCloudURL = "https://cloud.test"
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status:        status.NewOK(ctx),
				StorageSpaces: []*provider.StorageSpace{{Owner: currentUser, Root: &provider.ResourceId{}}},
			}, nil)
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewOK(ctx),
				Infos: []*provider.ResourceInfo{
					{
						Type:     provider.ResourceType_RESOURCE_TYPE_FILE,
						Id:       &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
						MimeType: "image/jpeg",
						Mtime:    utils.TimeToTS(time.Now()),
					},
				},
			}, nil)
			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children?$expand=thumbnails", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusOK))
			data, err := io.ReadAll(rr.Body)
			Expect(err).ToNot(HaveOccurred())

			res := itemsList{}
			Expect(json.Unmarshal(data, &res)).To(Succeed())
			Expect(len(res.Value)).To(Equal(1))
			Expect(res.Value[0].Thumbnails).To(HaveLen(1))
			Expect(res.Value[0].Thumbnails[0].Small.GetUrl()).To(Equal(
				"https://cloud.test/dav/spaces/storageid$spaceid!opaqueid" +
					"?scalingup=0&preview=1&processor=thumbnail&x=36&y=36",
			))
		})

		It("returns the allowed actions when requested via $select", func() {
			gatewayClient.On("ListStorageSpaces", mock.Anything, mock.Anything).Return(&provider.ListStorageSpacesResponse{
				Status:        status.NewOK(ctx),
				StorageSpaces: []*provider.StorageSpace{{Owner: currentUser, Root: &provider.ResourceId{}}},
			}, nil)
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewOK(ctx),
				Infos: []*provider.ResourceInfo{
					{
						Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
						Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
						Etag:  "etag",
						Mtime: utils.TimeToTS(time.Now()),
						PermissionSet: &provider.ResourcePermissions{
							GetPath:              true,
							InitiateFileDownload: true,
						},
					},
				},
			}, nil)
			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/me/drive/root/children?$select=@libre.graph.permissions.actions.allowedValues", nil)
			r = r.WithContext(revactx.ContextSetUser(ctx, currentUser))
			svc.GetRootDriveChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusOK))
			data, err := io.ReadAll(rr.Body)
			Expect(err).ToNot(HaveOccurred())

			res := itemsList{}
			Expect(json.Unmarshal(data, &res)).To(Succeed())
			Expect(len(res.Value)).To(Equal(1))
			Expect(res.Value[0].GetLibreGraphPermissionsActionsAllowedValues()).To(ConsistOf(
				unifiedrole.DriveItemPathRead,
				unifiedrole.DriveItemContentRead,
			))
		})
	})

	Describe("GetDriveItem", func() {
		var (
			folderInfo *provider.ResourceInfo
			childInfo  *provider.ResourceInfo
			mtime      = time.Now()
		)

		newRequest := func(query string) *http.Request {
			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/drives/storageid$spaceid/items/storageid$spaceid!nodeid"+query, nil)
			rctx := chi.NewRouteContext()
			rctx.URLParams.Add("driveID", "storageid$spaceid")
			rctx.URLParams.Add("driveItemID", "storageid$spaceid!nodeid")
			return r.WithContext(context.WithValue(revactx.ContextSetUser(ctx, currentUser), chi.RouteCtxKey, rctx))
		}

		getItem := func(r *http.Request) libregraph.DriveItem {
			svc.GetDriveItem(rr, r)
			Expect(rr.Code).To(Equal(http.StatusOK))
			data, err := io.ReadAll(rr.Body)
			Expect(err).ToNot(HaveOccurred())

			item := libregraph.DriveItem{}
			Expect(json.Unmarshal(data, &item)).To(Succeed())
			return item
		}

		BeforeEach(func() {
			folderInfo = &provider.ResourceInfo{
				Type:  provider.ResourceType_RESOURCE_TYPE_CONTAINER,
				Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "nodeid"},
				Etag:  "etag",
				Mtime: utils.TimeToTS(mtime),
			}
			gatewayClient.On("Stat", mock.Anything, mock.Anything).Return(&provider.StatResponse{
				Status: status.NewOK(ctx),
				Info:   folderInfo,
			}, nil)
			childInfo = &provider.ResourceInfo{
				Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
				Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
				Etag:  "etag",
				Mtime: utils.TimeToTS(mtime),
			}
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewOK(ctx),
				Infos:  []*provider.ResourceInfo{childInfo},
			}, nil)
		})

		It("leaves children unset without $expand", func() {
			Expect(getItem(newRequest("")).Children).To(BeNil())
			gatewayClient.AssertNotCalled(GinkgoT(), "ListContainer", mock.Anything, mock.Anything)
		})

		It("returns the children when requested via $expand", func() {
			item := getItem(newRequest("?$expand=children"))
			Expect(item.Children).To(HaveLen(1))
			Expect(item.Children[0].GetId()).To(Equal("storageid$spaceid!opaqueid"))
			Expect(item.Children[0].GetETag()).To(Equal("etag"))
		})

		It("leaves children unset for a file", func() {
			folderInfo.Type = provider.ResourceType_RESOURCE_TYPE_FILE

			Expect(getItem(newRequest("?$expand=children")).Children).To(BeNil())
			gatewayClient.AssertNotCalled(GinkgoT(), "ListContainer", mock.Anything, mock.Anything)
		})

		Context("$expand=thumbnails", func() {
			const previewURL = "https://cloud.test/dav/spaces/storageid$spaceid!nodeid" +
				"?scalingup=0&preview=1&processor=thumbnail"

			BeforeEach(func() {
				cfg.Commons.OpenCloudURL = "https://cloud.test"
				folderInfo.Type = provider.ResourceType_RESOURCE_TYPE_FILE
				folderInfo.MimeType = "image/jpeg"
			})

			It("leaves thumbnails unset without $expand", func() {
				Expect(getItem(newRequest("")).Thumbnails).To(BeNil())
			})

			It("returns the thumbnail urls when requested", func() {
				thumbnails := getItem(newRequest("?$expand=thumbnails")).Thumbnails

				Expect(thumbnails).To(HaveLen(1))
				Expect(thumbnails[0].Small.GetUrl()).To(Equal(previewURL + "&x=36&y=36"))
				Expect(thumbnails[0].Medium.GetUrl()).To(Equal(previewURL + "&x=48&y=48"))
				Expect(thumbnails[0].Large.GetUrl()).To(Equal(previewURL + "&x=96&y=96"))
			})

			It("leaves thumbnails unset for a mime type the thumbnailer cannot render", func() {
				folderInfo.MimeType = "application/zip"

				Expect(getItem(newRequest("?$expand=thumbnails")).Thumbnails).To(BeNil())
			})

			It("adds them to expanded children as well", func() {
				folderInfo.Type = provider.ResourceType_RESOURCE_TYPE_CONTAINER
				folderInfo.MimeType = ""
				childInfo.MimeType = "image/jpeg"

				item := getItem(newRequest("?$expand=children,thumbnails"))

				// a folder has no preview of its own
				Expect(item.Thumbnails).To(BeNil())
				Expect(item.Children).To(HaveLen(1))
				Expect(item.Children[0].Thumbnails).To(HaveLen(1))
			})
		})
	})

	Describe("GetDriveItem $expand=children error", func() {
		It("propagates a failing child listing", func() {
			gatewayClient.On("Stat", mock.Anything, mock.Anything).Return(&provider.StatResponse{
				Status: status.NewOK(ctx),
				Info: &provider.ResourceInfo{
					Type:  provider.ResourceType_RESOURCE_TYPE_CONTAINER,
					Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "nodeid"},
					Mtime: utils.TimeToTS(time.Now()),
				},
			}, nil)
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewNotFound(ctx, "not found"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/drives/storageid$spaceid/items/storageid$spaceid!nodeid?$expand=children", nil)
			rctx := chi.NewRouteContext()
			rctx.URLParams.Add("driveID", "storageid$spaceid")
			rctx.URLParams.Add("driveItemID", "storageid$spaceid!nodeid")
			r = r.WithContext(context.WithValue(revactx.ContextSetUser(ctx, currentUser), chi.RouteCtxKey, rctx))

			svc.GetDriveItem(rr, r)
			Expect(rr.Code).To(Equal(http.StatusNotFound))
		})
	})

	Describe("GetDriveItemChildren", func() {
		It("handles ListContainer not found", func() {
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewNotFound(ctx, "not found"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/drives/storageid$spaceid/items/storageid$spaceid!nodeid/children", nil)
			rctx := chi.NewRouteContext()
			rctx.URLParams.Add("driveID", "storageid$spaceid")
			rctx.URLParams.Add("driveItemID", "storageid$spaceid!nodeid")
			r = r.WithContext(context.WithValue(revactx.ContextSetUser(ctx, currentUser), chi.RouteCtxKey, rctx))
			svc.GetDriveItemChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusNotFound))
		})

		It("handles ListContainer permission denied as not found", func() {
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewPermissionDenied(ctx, errors.New("denied"), "denied"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/drives/storageid$spaceid/items/storageid$spaceid!nodeid/children", nil)
			rctx := chi.NewRouteContext()
			rctx.URLParams.Add("driveID", "storageid$spaceid")
			rctx.URLParams.Add("driveItemID", "storageid$spaceid!nodeid")
			r = r.WithContext(context.WithValue(revactx.ContextSetUser(ctx, currentUser), chi.RouteCtxKey, rctx))
			svc.GetDriveItemChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusNotFound))
		})

		It("handles ListContainer error", func() {
			gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
				Status: status.NewInternal(ctx, "internal"),
			}, nil)

			r := httptest.NewRequest(http.MethodGet, "/graph/v1.0/drives/storageid$spaceid/items/storageid$spaceid!nodeid/children", nil)
			rctx := chi.NewRouteContext()
			rctx.URLParams.Add("driveID", "storageid$spaceid")
			rctx.URLParams.Add("driveItemID", "storageid$spaceid!nodeid")
			r = r.WithContext(context.WithValue(revactx.ContextSetUser(ctx, currentUser), chi.RouteCtxKey, rctx))
			svc.GetDriveItemChildren(rr, r)
			Expect(rr.Code).To(Equal(http.StatusInternalServerError))
		})

		Context("it succeeds", func() {
			var (
				r     *http.Request
				mtime = time.Now()
			)

			BeforeEach(func() {
				r = httptest.NewRequest(http.MethodGet, "/graph/v1.0/drives/storageid$spaceid/items/storageid$spaceid!nodeid/children", nil)
				rctx := chi.NewRouteContext()
				rctx.URLParams.Add("driveID", "storageid$spaceid")
				rctx.URLParams.Add("driveItemID", "storageid$spaceid!nodeid")
				r = r.WithContext(context.WithValue(revactx.ContextSetUser(ctx, currentUser), chi.RouteCtxKey, rctx))
			})

			assertItemsList := func(length int) itemsList {
				svc.GetDriveItemChildren(rr, r)
				Expect(rr.Code).To(Equal(http.StatusOK))
				data, err := io.ReadAll(rr.Body)
				Expect(err).ToNot(HaveOccurred())

				res := itemsList{}

				err = json.Unmarshal(data, &res)
				Expect(err).ToNot(HaveOccurred())

				Expect(len(res.Value)).To(Equal(length))
				Expect(res.Value[0].GetLastModifiedDateTime().Equal(mtime)).To(BeTrue())
				Expect(res.Value[0].GetETag()).To(Equal("etag"))
				Expect(res.Value[0].GetId()).To(Equal("storageid$spaceid!opaqueid"))
				Expect(res.Value[0].GetId()).To(Equal("storageid$spaceid!opaqueid"))

				return res
			}

			It("paginates an explicitly requested folder and rechecks access for continuation", func() {
				items := []*provider.ResourceInfo{
					{Type: provider.ResourceType_RESOURCE_TYPE_FILE, Id: &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "b"}, Etag: "etag", Mtime: utils.TimeToTS(mtime)},
					{Type: provider.ResourceType_RESOURCE_TYPE_FILE, Id: &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "a"}, Etag: "etag", Mtime: utils.TimeToTS(mtime)},
				}
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx), Infos: items,
				}, nil).Twice()
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewPermissionDenied(ctx, errors.New("denied"), "denied"),
				}, nil).Once()
				r.URL.RawQuery = "gc-page-size=1"
				svc.GetDriveItemChildren(rr, r)
				Expect(rr.Code).To(Equal(http.StatusOK))
				Expect(rr.Header().Get("Cache-Control")).To(Equal("no-store"))
				var first struct {
					Value []libregraph.DriveItem `json:"value"`
					Next  string                 `json:"@odata.nextLink"`
				}
				Expect(json.Unmarshal(rr.Body.Bytes(), &first)).To(Succeed())
				Expect(first.Value).To(HaveLen(1))
				Expect(first.Value[0].GetId()).To(Equal("storageid$spaceid!a"))
				Expect(first.Next).To(HavePrefix("?gc-page-size=1&"))
				r.URL.RawQuery = first.Next[1:]
				second := httptest.NewRecorder()
				svc.GetDriveItemChildren(second, r)
				Expect(second.Code).To(Equal(http.StatusOK))
				last := first
				last.Next = ""
				Expect(json.Unmarshal(second.Body.Bytes(), &last)).To(Succeed())
				Expect(last.Value).To(HaveLen(1))
				Expect(last.Value[0].GetId()).To(Equal("storageid$spaceid!b"))
				Expect(last.Next).To(BeEmpty())
				denied := httptest.NewRecorder()
				svc.GetDriveItemChildren(denied, r)
				Expect(denied.Code).To(Equal(http.StatusNotFound))
				Expect(denied.Body.String()).NotTo(ContainSubstring("storageid$spaceid!b"))
			})

			It("returns a generic file", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:              provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:                &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:              "etag",
							Mtime:             utils.TimeToTS(mtime),
							ArbitraryMetadata: nil,
						},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].Audio).To(BeNil())
				Expect(res.Value[0].Location).To(BeNil())
				Expect(res.Value[0].LibreGraphMeFollowing).To(BeNil())
				Expect(res.Value[0].LibreGraphTags).To(BeNil())
				Expect(res.Value[0].PendingOperations).To(BeNil())
			})

			It("returns the allowed actions when selected", func() {
				r = r.WithContext(r.Context())
				q := r.URL.Query()
				q.Add("$select", "@libre.graph.permissions.actions.allowedValues")
				r.URL.RawQuery = q.Encode()

				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:  "etag",
							Mtime: utils.TimeToTS(mtime),
							PermissionSet: &provider.ResourcePermissions{
								GetPath:              true,
								InitiateFileDownload: true,
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].GetLibreGraphPermissionsActionsAllowedValues()).To(ConsistOf(
					unifiedrole.DriveItemPathRead,
					unifiedrole.DriveItemContentRead,
				))
			})

			It("omits share types unless they are selected", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:   provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:     &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:   "etag",
							Mtime:  utils.TimeToTS(mtime),
							Opaque: utils.AppendPlainToOpaque(nil, "share-types", "1,2"),
						},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].LibreGraphShareTypes).To(BeNil())
				gatewayClient.AssertNotCalled(GinkgoT(), "ListPublicShares", mock.Anything, mock.Anything)
			})

			It("returns the share types of an item when selected", func() {
				r = r.WithContext(r.Context())
				q := r.URL.Query()
				q.Add("$select", "@libre.graph.shareTypes")
				r.URL.RawQuery = q.Encode()

				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:   provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:     &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:   "etag",
							Mtime:  utils.TimeToTS(mtime),
							Opaque: utils.AppendPlainToOpaque(nil, "share-types", "1,2"),
						},
					},
				}, nil)
				gatewayClient.On("ListPublicShares", mock.Anything, mock.Anything).Return(&link.ListPublicSharesResponse{
					Status: status.NewOK(ctx),
					Share: []*link.PublicShare{
						{ResourceId: &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"}},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].LibreGraphShareTypes).To(ConsistOf("user", "group", "link"))
			})

			It("reports an email share as an email share type", func() {
				q := r.URL.Query()
				q.Add("$select", "@libre.graph.shareTypes")
				r.URL.RawQuery = q.Encode()

				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:   provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:     &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:   "etag",
							Mtime:  utils.TimeToTS(mtime),
							Opaque: utils.AppendPlainToOpaque(nil, "share-types", "4"),
						},
					},
				}, nil)
				gatewayClient.On("ListPublicShares", mock.Anything, mock.Anything).Return(&link.ListPublicSharesResponse{
					Status: status.NewOK(ctx),
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].LibreGraphShareTypes).To(ConsistOf("email"))
			})

			It("reports user and email shares as separate share types", func() {
				q := r.URL.Query()
				q.Add("$select", "@libre.graph.shareTypes")
				r.URL.RawQuery = q.Encode()

				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:   provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:     &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:   "etag",
							Mtime:  utils.TimeToTS(mtime),
							Opaque: utils.AppendPlainToOpaque(nil, "share-types", "1,4"),
						},
					},
				}, nil)
				gatewayClient.On("ListPublicShares", mock.Anything, mock.Anything).Return(&link.ListPublicSharesResponse{
					Status: status.NewOK(ctx),
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].LibreGraphShareTypes).To(Equal([]string{"user", "email"}))
			})

			It("reports only the link when the item has no grants", func() {
				q := r.URL.Query()
				q.Add("$select", "@libre.graph.shareTypes")
				r.URL.RawQuery = q.Encode()

				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:  "etag",
							Mtime: utils.TimeToTS(mtime),
						},
					},
				}, nil)
				gatewayClient.On("ListPublicShares", mock.Anything, mock.Anything).Return(&link.ListPublicSharesResponse{
					Status: status.NewOK(ctx),
					Share: []*link.PublicShare{
						{ResourceId: &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"}},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].LibreGraphShareTypes).To(ConsistOf("link"))
			})

			It("keeps the grant types when the public share lookup fails", func() {
				q := r.URL.Query()
				q.Add("$select", "@libre.graph.shareTypes")
				r.URL.RawQuery = q.Encode()

				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:   provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:     &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:   "etag",
							Mtime:  utils.TimeToTS(mtime),
							Opaque: utils.AppendPlainToOpaque(nil, "share-types", "1"),
						},
					},
				}, nil)
				gatewayClient.On("ListPublicShares", mock.Anything, mock.Anything).Return(nil, errors.New("nope"))

				res := assertItemsList(1)
				Expect(res.Value[0].LibreGraphShareTypes).To(ConsistOf("user"))
			})

			It("returns the lock info of a locked item", func() {
				// a lock time with a non-UTC offset, the way reva writes it
				lockTime := time.Now().Truncate(time.Second).In(time.FixedZone("CEST", 2*60*60))
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:  "etag",
							Mtime: utils.TimeToTS(mtime),
							Lock: &provider.Lock{
								Type:       provider.LockType_LOCK_TYPE_EXCL,
								AppName:    "Collabora",
								User:       &userpb.UserId{OpaqueId: "user-id"},
								Expiration: &typesv1beta1.Timestamp{Seconds: uint64(lockTime.Add(time.Hour).Unix())},
								Opaque: utils.AppendPlainToOpaque(
									utils.AppendPlainToOpaque(nil, "lockownername", "Alice Hansen"),
									"locktime", lockTime.Format(time.RFC3339)),
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				lock := res.Value[0].LockInfo
				Expect(lock).ToNot(BeNil())
				Expect(lock.GetLockType()).To(Equal("exclusive"))
				Expect(lock.GetLibreGraphAppName()).To(Equal("Collabora"))
				Expect(lock.GetCreatedDateTime()).To(BeTemporally("==", lockTime))
				Expect(lock.GetCreatedDateTime().Location()).To(Equal(time.UTC))
				Expect(lock.GetExpirationDateTime().Location()).To(Equal(time.UTC))
				Expect(lock.GetExpirationDateTime()).To(BeTemporally("==", lockTime.Add(time.Hour)))
				Expect(lock.GetOwners()).To(HaveLen(1))
				Expect(lock.GetOwners()[0].GetId()).To(Equal("user-id"))
				Expect(lock.GetOwners()[0].GetDisplayName()).To(Equal("Alice Hansen"))
			})

			It("omits the lock info for an unlocked item", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:  "etag",
							Mtime: utils.TimeToTS(mtime),
						},
					},
				}, nil)

				Expect(assertItemsList(1).Value[0].LockInfo).To(BeNil())
			})

			It("reports a pending content update while the item is being processed", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:   provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:     &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:   "etag",
							Mtime:  utils.TimeToTS(mtime),
							Opaque: utils.AppendPlainToOpaque(nil, "status", "processing"),
						},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].PendingOperations).ToNot(BeNil())
				Expect(res.Value[0].PendingOperations.PendingContentUpdate).ToNot(BeNil())
				Expect(res.Value[0].PendingOperations.PendingContentUpdate.QueuedDateTime).To(BeNil())
			})

			It("returns tags if metadata is available", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:  "etag",
							Mtime: utils.TimeToTS(mtime),
							ArbitraryMetadata: &provider.ArbitraryMetadata{
								Metadata: map[string]string{
									"tags": "marketing,important",
								},
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].GetLibreGraphTags()).To(ConsistOf("marketing", "important"))
			})

			It("returns the following state if metadata is available", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:  provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:    &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:  "etag",
							Mtime: utils.TimeToTS(mtime),
							ArbitraryMetadata: &provider.ArbitraryMetadata{
								Metadata: map[string]string{
									"http://owncloud.org/ns/favorite": "1",
								},
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].GetLibreGraphMeFollowing()).To(BeTrue())
			})

			It("reports not following if the favorite flag is absent", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:              provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:                &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:              "etag",
							Mtime:             utils.TimeToTS(mtime),
							ArbitraryMetadata: &provider.ArbitraryMetadata{Metadata: map[string]string{}},
						},
					},
				}, nil)

				res := assertItemsList(1)
				Expect(res.Value[0].LibreGraphMeFollowing).ToNot(BeNil())
				Expect(res.Value[0].GetLibreGraphMeFollowing()).To(BeFalse())
			})

			It("returns the audio facet if metadata is available", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:     provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:       &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:     "etag",
							Mtime:    utils.TimeToTS(mtime),
							MimeType: "audio/mpeg",
							ArbitraryMetadata: &provider.ArbitraryMetadata{
								Metadata: map[string]string{
									"libre.graph.audio.album":             "Some Album",
									"libre.graph.audio.albumArtist":       "Some AlbumArtist",
									"libre.graph.audio.artist":            "Some Artist",
									"libre.graph.audio.bitrate":           "192",
									"libre.graph.audio.composers":         "Some Composers",
									"libre.graph.audio.copyright":         "Some Copyright",
									"libre.graph.audio.disc":              "2",
									"libre.graph.audio.discCount":         "5",
									"libre.graph.audio.duration":          "225000",
									"libre.graph.audio.genre":             "Some Genre",
									"libre.graph.audio.hasDrm":            "false",
									"libre.graph.audio.isVariableBitrate": "true",
									"libre.graph.audio.title":             "Some Title",
									"libre.graph.audio.track":             "6",
									"libre.graph.audio.trackCount":        "9",
									"libre.graph.audio.year":              "1994",
								},
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				audio := res.Value[0].Audio

				Expect(audio).ToNot(BeNil())
				Expect(audio.Album).To(Equal(libregraph.PtrString("Some Album")))
				Expect(audio.AlbumArtist).To(Equal(libregraph.PtrString("Some AlbumArtist")))
				Expect(audio.Artist).To(Equal(libregraph.PtrString("Some Artist")))
				Expect(audio.Bitrate).To(Equal(libregraph.PtrInt64(192)))
				Expect(audio.Composers).To(Equal(libregraph.PtrString("Some Composers")))
				Expect(audio.Copyright).To(Equal(libregraph.PtrString("Some Copyright")))
				Expect(audio.Disc).To(Equal(libregraph.PtrInt32(2)))
				Expect(audio.DiscCount).To(Equal(libregraph.PtrInt32(5)))
				Expect(audio.Duration).To(Equal(libregraph.PtrInt64(225000)))
				Expect(audio.Genre).To(Equal(libregraph.PtrString("Some Genre")))
				Expect(audio.HasDrm).To(Equal(libregraph.PtrBool(false)))
				Expect(audio.IsVariableBitrate).To(Equal(libregraph.PtrBool(true)))
				Expect(audio.Title).To(Equal(libregraph.PtrString("Some Title")))
				Expect(audio.Track).To(Equal(libregraph.PtrInt32(6)))
				Expect(audio.TrackCount).To(Equal(libregraph.PtrInt32(9)))
				Expect(audio.Year).To(Equal(libregraph.PtrInt32(1994)))
			})

			It("returns the location facet if metadata is available", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:     provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:       &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:     "etag",
							Mtime:    utils.TimeToTS(mtime),
							MimeType: "image/jpeg",
							ArbitraryMetadata: &provider.ArbitraryMetadata{
								Metadata: map[string]string{
									"libre.graph.location.altitude":  "1047.7",
									"libre.graph.location.latitude":  "49.48675890884328",
									"libre.graph.location.longitude": "11.103870357204285",
								},
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				location := res.Value[0].Location

				Expect(location).ToNot(BeNil())
				Expect(location.Altitude).To(Equal(libregraph.PtrFloat64(1047.7)))
				Expect(location.Latitude).To(Equal(libregraph.PtrFloat64(49.48675890884328)))
				Expect(location.Longitude).To(Equal(libregraph.PtrFloat64(11.103870357204285)))
			})

			It("returns the image facet if metadata is available", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:     provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:       &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:     "etag",
							Mtime:    utils.TimeToTS(mtime),
							MimeType: "image/jpeg",
							ArbitraryMetadata: &provider.ArbitraryMetadata{
								Metadata: map[string]string{
									"libre.graph.image.width":  "1234",
									"libre.graph.image.height": "987",
								},
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				image := res.Value[0].Image

				Expect(image).ToNot(BeNil())
				Expect(image.Width).To(Equal(libregraph.PtrInt32(1234)))
				Expect(image.Height).To(Equal(libregraph.PtrInt32(987)))
			})

			It("returns the photo facet if metadata is available", func() {
				gatewayClient.On("ListContainer", mock.Anything, mock.Anything).Return(&provider.ListContainerResponse{
					Status: status.NewOK(ctx),
					Infos: []*provider.ResourceInfo{
						{
							Type:     provider.ResourceType_RESOURCE_TYPE_FILE,
							Id:       &provider.ResourceId{StorageId: "storageid", SpaceId: "spaceid", OpaqueId: "opaqueid"},
							Etag:     "etag",
							Mtime:    utils.TimeToTS(mtime),
							MimeType: "image/jpeg",
							ArbitraryMetadata: &provider.ArbitraryMetadata{
								Metadata: map[string]string{
									"libre.graph.photo.cameraMake":          "Canon",
									"libre.graph.photo.cameraModel":         "Cannon EOS 5D Mark III",
									"libre.graph.photo.exposureDenominator": "100",
									"libre.graph.photo.exposureNumerator":   "1",
									"libre.graph.photo.fNumber":             "1.8",
									"libre.graph.photo.focalLength":         "50",
									"libre.graph.photo.iso":                 "400",
									"libre.graph.photo.orientation":         "1",
									"libre.graph.photo.takenDateTime":       "2018-01-01T12:34:56Z",
								},
							},
						},
					},
				}, nil)

				res := assertItemsList(1)
				photo := res.Value[0].Photo

				Expect(photo).ToNot(BeNil())
				Expect(photo.CameraMake).To(Equal(libregraph.PtrString("Canon")))
				Expect(photo.CameraModel).To(Equal(libregraph.PtrString("Cannon EOS 5D Mark III")))
				Expect(photo.ExposureDenominator).To(Equal(libregraph.PtrFloat64(100)))
				Expect(photo.ExposureNumerator).To(Equal(libregraph.PtrFloat64(1)))
				Expect(photo.FNumber).To(Equal(libregraph.PtrFloat64(1.8)))
				Expect(photo.FocalLength).To(Equal(libregraph.PtrFloat64(50)))
				Expect(photo.Iso).To(Equal(libregraph.PtrInt32(400)))
				Expect(photo.Orientation).To(Equal(libregraph.PtrInt32(1)))
				Expect(photo.TakenDateTime).To(Equal(libregraph.PtrTime(time.Date(2018, 1, 1, 12, 34, 56, 0, time.UTC))))
			})
		})
	})
})
