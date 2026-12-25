// SPDX-License-Identifier: Apache-2.0
package svc

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	gateway "github.com/cs3org/go-cs3apis/cs3/gateway/v1beta1"
	rpc "github.com/cs3org/go-cs3apis/cs3/rpc/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/go-chi/render"
	"github.com/google/uuid"
	revactx "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp"
	"github.com/opencloud-eu/reva/v3/pkg/storage/utils/chunking"
	"github.com/opencloud-eu/reva/v3/pkg/utils"
	"golang.org/x/text/unicode/norm"

	"github.com/opencloud-eu/opencloud/services/graph/pkg/errorcode"
)

// The content never passes through this service, so this only bounds one transfer.
const maxExclusiveSessionBytes = 2 * 1024 * 1024 * 1024
const maxExclusiveSessionBody = 4096

// As long as the links the proxy signs for other uploads.
const exclusiveCapabilityLifetime = 24 * time.Hour

var errExclusiveRequest = errors.New("invalid exclusive upload session request")
var errExclusiveReceipt = errors.New("exclusive upload session could not be confirmed")
var exclusiveTokenSyntax = regexp.MustCompile(`^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$`)
var exclusiveIDPart = regexp.MustCompile(`^[A-Za-z0-9_.@+-]{1,512}$`)
var portableReservedName = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\.)`)

// This is a deliberately narrower opt-in contract, not a change to the
// unconditional upstream session API. Never ignore a supplied condition.
func exclusiveSessionRequested(h http.Header) (bool, error) {
	for _, key := range []string{"If-Match", "If-Unmodified-Since", "If-Modified-Since", "If-Range"} {
		if len(h.Values(key)) != 0 {
			return false, errExclusiveRequest
		}
	}
	conditions := h.Values("If-None-Match")
	if len(conditions) == 0 {
		return false, nil
	}
	if len(conditions) != 1 || conditions[0] != "*" {
		return false, errExclusiveRequest
	}
	return true, nil
}

// Read only explicitly permitted fields, rejecting duplicate keys rather than
// accepting the JSON decoder's usual last-value-wins behavior.
func strictUploadObject(raw []byte, keys ...string) (map[string]json.RawMessage, error) {
	d := json.NewDecoder(bytes.NewReader(raw))
	start, e := d.Token()
	if e != nil || start != json.Delim('{') {
		return nil, errExclusiveRequest
	}
	fields := make(map[string]json.RawMessage, len(keys))
	for d.More() {
		k, e := d.Token()
		key, ok := k.(string)
		if e != nil || !ok {
			return nil, errExclusiveRequest
		}
		allowed := false
		for _, v := range keys {
			if key == v {
				allowed = true
				break
			}
		}
		if _, dup := fields[key]; dup || !allowed {
			return nil, errExclusiveRequest
		}
		var value json.RawMessage
		if d.Decode(&value) != nil {
			return nil, errExclusiveRequest
		}
		fields[key] = value
	}
	end, e := d.Token()
	if e != nil || end != json.Delim('}') {
		return nil, errExclusiveRequest
	}
	if _, e = d.Token(); e != io.EOF {
		return nil, errExclusiveRequest
	}
	return fields, nil
}

func portableUploadName(name string) bool {
	if name == "" || len(name) > 255 || !utf8.ValidString(name) || !norm.NFC.IsNormalString(name) ||
		strings.TrimSpace(name) != name || name == "." || name == ".." || strings.HasSuffix(name, ".") ||
		strings.ContainsAny(name, `<>:"/\|?*%`) || portableReservedName.MatchString(name) || chunking.IsChunked(name) {
		return false
	}
	for _, r := range name {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || r == utf8.RuneError {
			return false
		}
	}
	return true
}

func parseExclusiveSession(r *http.Request) (string, int64, error) {
	// This request creates an admitted session; it is not a TUS data
	// request. Do not silently discard caller-supplied checksum or length
	// promises, compression, or alternate transfer framing.
	for _, key := range []string{"Upload-Checksum", "Upload-Length", "Upload-Offset", "Upload-Metadata", "Upload-Defer-Length", "Upload-Concat", "Tus-Resumable", "Content-Range", "Content-Encoding"} {
		if len(r.Header.Values(key)) != 0 {
			return "", 0, errExclusiveRequest
		}
	}
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" || len(r.Header.Values("Content-Type")) != 1 ||
		r.URL.RawQuery != "" || r.URL.ForceQuery || r.Body == nil || r.ContentLength > maxExclusiveSessionBody {
		return "", 0, errExclusiveRequest
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxExclusiveSessionBody+1))
	if err != nil || len(raw) > maxExclusiveSessionBody || !utf8.Valid(raw) {
		return "", 0, errExclusiveRequest
	}
	root, err := strictUploadObject(raw, "item")
	if err != nil {
		return "", 0, errExclusiveRequest
	}
	item, err := strictUploadObject(root["item"], "name", "fileSize", "@microsoft.graph.conflictBehavior")
	if err != nil || len(item) != 3 {
		return "", 0, errExclusiveRequest
	}
	var name, behavior string
	var size int64
	if json.Unmarshal(item["name"], &name) != nil || json.Unmarshal(item["@microsoft.graph.conflictBehavior"], &behavior) != nil ||
		json.Unmarshal(item["fileSize"], &size) != nil || behavior != "fail" || !portableUploadName(name) ||
		size < 1 || size > maxExclusiveSessionBytes || strconv.FormatInt(size, 10) != string(item["fileSize"]) {
		return "", 0, errExclusiveRequest
	}
	return name, size, nil
}

type exclusiveUploadSession struct {
	UploadURL    string `json:"uploadUrl"`
	Protocol     string `json:"protocol"`
	UploadLength int64  `json:"uploadLength"`
}

// Return only the existing signed TUS gateway capability, never the simple
// protocol, provider address, unrelated opaque data or a client-controlled
// origin. Syntax checking here is not authentication; the gateway validates
// the existing token signature and claims at use.
func exclusiveBaseOK(base *url.URL) bool {
	return base != nil && base.Scheme == "https" && base.Host != "" && base.User == nil &&
		base.Opaque == "" && base.RawQuery == "" && base.Fragment == "" && !base.ForceQuery &&
		base.RawPath == "" && (base.Path == "" || base.Path == "/")
}

// exposedTusTarget admits only the upload endpoint of a storage data server, the
// same targets for which the proxy signs links in responses to TUS requests.
func exposedTusTarget(endpoint *url.URL) bool {
	id, ok := strings.CutPrefix(endpoint.Path, "/data/tus/")
	parsed, err := uuid.Parse(id)
	return ok && err == nil && parsed.String() == id && endpoint.Host != "" && endpoint.User == nil &&
		(endpoint.Scheme == "http" || endpoint.Scheme == "https") && endpoint.Opaque == "" && endpoint.RawPath == "" &&
		endpoint.RawQuery == "" && !endpoint.ForceQuery && endpoint.Fragment == ""
}

// exclusiveTusURL accepts a receipt the CS3 gateway has signed already. A storage
// that exposes its data server gets no signature there; its endpoint is internal
// and never returned, only a capability signed with the existing transfer secret.
func exclusiveTusURL(base *url.URL, secret string, res *gateway.InitiateFileUploadResponse) (string, error) {
	if !exclusiveBaseOK(base) || res == nil || res.GetOpaque().GetMap()["created"] == nil ||
		utils.ReadPlainFromOpaque(res.Opaque, "created") != "true" {
		return "", errExclusiveReceipt
	}
	var tus *gateway.FileUploadProtocol
	for _, p := range res.GetProtocols() {
		if p == nil {
			return "", errExclusiveReceipt
		}
		if p.GetProtocol() == "tus" {
			if tus != nil {
				return "", errExclusiveReceipt
			}
			tus = p
		}
	}
	if tus == nil {
		return "", errExclusiveReceipt
	}
	endpoint, e := url.Parse(tus.GetUploadEndpoint())
	token := tus.GetToken()
	if e == nil && token == "" && exposedTusTarget(endpoint) {
		token, e = rhttp.SignTransfer(endpoint.String(), rhttp.TransferTusUpload, secret, time.Now().Add(exclusiveCapabilityLifetime))
		if e != nil {
			return "", errExclusiveReceipt
		}
		return "/data/" + token, nil
	}
	if e != nil || endpoint.Scheme != base.Scheme || endpoint.Host != base.Host || endpoint.User != nil ||
		endpoint.Opaque != "" || endpoint.RawQuery != "" || endpoint.ForceQuery || endpoint.Fragment != "" ||
		endpoint.RawPath != "" || (endpoint.Path != "/data" && endpoint.Path != "/data/") ||
		len(token) > 8192 || !exclusiveTokenSyntax.MatchString(token) {
		return "", errExclusiveReceipt
	}
	return "/data/" + token, nil
}

func validExclusiveParent(parent *provider.ResourceId) bool {
	valid := func(part string) bool {
		return exclusiveIDPart.MatchString(part) && part != "." && part != ".."
	}
	return parent != nil && valid(parent.GetStorageId()) && valid(parent.GetSpaceId()) &&
		(parent.GetOpaqueId() == "" || valid(parent.GetOpaqueId()))
}

func (g Graph) createExclusiveUploadSession(w http.ResponseWriter, r *http.Request, parent *provider.ResourceId) {
	w.Header().Set("Cache-Control", "no-store")
	if user, ok := revactx.ContextGetUser(r.Context()); !ok || user.GetId().GetOpaqueId() == "" {
		errorcode.Unauthenticated.Render(w, r, http.StatusUnauthorized, "Authentication required")
		return
	}
	name, size, err := parseExclusiveSession(r)
	if err != nil || !validExclusiveParent(parent) {
		errorcode.InvalidRequest.Render(w, r, http.StatusBadRequest, errExclusiveRequest.Error())
		return
	}
	if !exclusiveBaseOK(g.publicBaseURL) {
		errorcode.InvalidRequest.Render(w, r, http.StatusNotImplemented, "Exclusive upload gateway not supported")
		return
	}
	client, err := g.gatewaySelector.Next()
	if err != nil {
		errorcode.ServiceNotAvailable.Render(w, r, http.StatusServiceUnavailable, "Upload initiation unavailable")
		return
	}
	res, err := client.InitiateFileUpload(r.Context(), &provider.InitiateFileUploadRequest{
		Ref:     &provider.Reference{ResourceId: parent, Path: utils.MakeRelativePath(name)},
		Opaque:  utils.AppendPlainToOpaque(nil, "Upload-Length", strconv.FormatInt(size, 10)),
		Options: &provider.InitiateFileUploadRequest_IfNotExist{IfNotExist: true},
	})
	if err != nil || res == nil || res.GetStatus() == nil || r.Context().Err() != nil {
		errorcode.GeneralException.Render(w, r, http.StatusBadGateway, errExclusiveReceipt.Error())
		return
	}
	switch res.GetStatus().GetCode() {
	case rpc.Code_CODE_OK:
		// Validate the admission receipt before disclosing a capability.
	case rpc.Code_CODE_ALREADY_EXISTS, rpc.Code_CODE_ABORTED, rpc.Code_CODE_FAILED_PRECONDITION:
		errorcode.InvalidRequest.Render(w, r, http.StatusPreconditionFailed, "Exclusive upload precondition failed")
		return
	case rpc.Code_CODE_NOT_FOUND, rpc.Code_CODE_PERMISSION_DENIED:
		errorcode.ItemNotFound.Render(w, r, http.StatusNotFound, "Destination unavailable")
		return
	case rpc.Code_CODE_UNAUTHENTICATED:
		errorcode.Unauthenticated.Render(w, r, http.StatusUnauthorized, "Authentication required")
		return
	case rpc.Code_CODE_UNIMPLEMENTED:
		errorcode.InvalidRequest.Render(w, r, http.StatusNotImplemented, "Exclusive upload not supported")
		return
	case rpc.Code_CODE_INVALID_ARGUMENT:
		errorcode.InvalidRequest.Render(w, r, http.StatusBadRequest, errExclusiveRequest.Error())
		return
	case rpc.Code_CODE_INSUFFICIENT_STORAGE:
		errorcode.GeneralException.Render(w, r, http.StatusInsufficientStorage, "Insufficient storage")
		return
	default:
		errorcode.GeneralException.Render(w, r, http.StatusBadGateway, errExclusiveReceipt.Error())
		return
	}
	uploadURL, err := exclusiveTusURL(g.publicBaseURL, g.config.TransferSecret, res)
	if err != nil {
		// A session might already exist. Do not retry or delete it.
		errorcode.GeneralException.Render(w, r, http.StatusBadGateway, errExclusiveReceipt.Error())
		return
	}
	render.Status(r, http.StatusOK)
	render.JSON(w, r, exclusiveUploadSession{UploadURL: uploadURL, Protocol: "tus", UploadLength: size})
}
