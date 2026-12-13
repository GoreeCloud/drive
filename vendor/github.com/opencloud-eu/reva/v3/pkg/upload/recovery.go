// SPDX-License-Identifier: Apache-2.0
package upload

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	user "github.com/cs3org/go-cs3apis/cs3/identity/user/v1beta1"
	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/gofrs/flock"
	"github.com/google/uuid"
	"github.com/opencloud-eu/reva/v3/pkg/audit"
	ctxpkg "github.com/opencloud-eu/reva/v3/pkg/ctx"
	"github.com/opencloud-eu/reva/v3/pkg/errtypes"
	"github.com/opencloud-eu/reva/v3/pkg/storage/pkg/decomposedfs/disk"
	"github.com/opencloud-eu/reva/v3/pkg/storage/utils/chunking"
)

const recoverySourceKey = "gc-recovery-source-sha256"
const maxRecoveryBytes int64 = 32 << 20

var recoveryDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)
var recoveryPart = regexp.MustCompile(`^[A-Za-z0-9_.@+-]{1,512}$`)
var recoveryReserved = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\.)`)
var recoveryName = regexp.MustCompile(`^[A-Za-z0-9_.@+ -]{1,255}$`)

// RecoveryRequest is provider-local, not a public API or an authentication
// mechanism. The caller must supply an independently authenticated context.
// Exact offset and prefix SHA-256 are computed from the client's source.
type RecoveryRequest struct {
	SessionID    string
	Destination  *provider.Reference
	Size         int64
	SourceSHA256 string
	Offset       int64
	PrefixSHA256 string
}

// RecoveryObservation describes a locked, synced staging snapshot. It is
// not a lease, a signed transfer credential, or authorization for a PATCH.
type RecoveryObservation struct {
	SessionID    string
	Resource     *provider.ResourceId
	Offset       int64
	Size         int64
	PrefixSHA256 string
	Expires      time.Time
}

func recoveryActor(ctx context.Context) (*user.UserId, bool) {
	u, ok := ctxpkg.ContextGetUser(ctx)
	id := u.GetId()
	return id, ok && id.GetOpaqueId() != "" && id.GetType() == user.UserType_USER_TYPE_PRIMARY && audit.PublicShareID(ctx) == ""
}
func recoveryDestination(ref *provider.Reference) bool {
	id := ref.GetResourceId()
	valid := func(s string) bool { return recoveryPart.MatchString(s) && s != "." && s != ".." }
	name := strings.TrimPrefix(ref.GetPath(), "./")
	return valid(id.GetStorageId()) && valid(id.GetSpaceId()) && valid(id.GetOpaqueId()) && recoveryName.MatchString(name) && name != "." && name != ".." && strings.TrimSpace(name) == name && !strings.HasSuffix(name, ".") && !recoveryReserved.MatchString(name) && !chunking.IsChunked(name) && filepath.Base(name) == name
}
func validRecoveryAdmission(ctx context.Context, ref *provider.Reference, size int64, metadata map[string]string, source string) bool {
	_, actor := recoveryActor(ctx)
	now := time.Now()
	deadline, e := strconv.ParseInt(metadata["expires"], 10, 64)
	_, deferred := metadata["sizedeferred"]
	return e == nil && deadline <= now.Add(24*time.Hour).Unix() && !deferred && actor && recoveryDestination(ref) && size > 0 && size <= maxRecoveryBytes && metadata["providerID"] == ref.GetResourceId().GetStorageId() && metadata["if-none-match"] == "*" && metadata["if-match"] == "" && metadata["if-unmodified-since"] == "" && metadata["expires"] != "" && !sessionExpired(metadata, now) && recoveryDigest.MatchString(source) && metadata["checksum"] == "" && metadata["sizedeferred"] == ""
}

// InitiateRecoverableUpload is deliberately provider-local. Do not route a
// recovery request through an older provider's ordinary initiation RPC.
func (c *coordinator) InitiateRecoverableUpload(ctx context.Context, ref *provider.Reference, size int64, source, expires string) (map[string]string, error) {
	return c.InitiateUpload(ctx, ref, size, map[string]string{
		"if-none-match": "*", "providerID": ref.GetResourceId().GetStorageId(),
		"expires": expires, recoverySourceKey: source,
	})
}

// InspectExclusiveRecovery revalidates the original actor and destination
// using the CURRENT request context, never the persisted executant context.
// It does not create a session, mutate metadata, or mint a capability.
func (c *coordinator) InspectExclusiveRecovery(ctx context.Context, req RecoveryRequest) (RecoveryObservation, error) {
	deny := errtypes.PermissionDenied("recoverable upload unavailable")
	actor, ok := recoveryActor(ctx)
	parsed, e := uuid.Parse(req.SessionID)
	if !ok || e != nil || parsed == uuid.Nil || parsed.String() != req.SessionID || !recoveryDestination(req.Destination) || req.Size < 1 || req.Size > maxRecoveryBytes || req.Offset < 0 || req.Offset >= req.Size || !recoveryDigest.MatchString(req.SourceSHA256) || !recoveryDigest.MatchString(req.PrefixSHA256) || ctx.Err() != nil {
		return RecoveryObservation{}, deny
	}
	store, ok := c.store.(*FileStore)
	if !ok || c.async || c.checkExclusiveUpload("*", false) != nil {
		return RecoveryObservation{}, deny
	}
	bin := filepath.Join(store.UploadDir(), req.SessionID)
	// Use the same shared-filesystem lock as WriteChunk and cancellation.
	// Never create a missing staging file.
	before, e := os.Lstat(bin)
	if e != nil || !before.Mode().IsRegular() {
		return RecoveryObservation{}, deny
	}
	lock := flock.New(bin, flock.SetFlag(os.O_RDWR))
	locked, e := lock.TryLock()
	if e != nil || !locked {
		return RecoveryObservation{}, deny
	}
	defer lock.Unlock()
	s, e := store.Get(ctx, req.SessionID)
	if e != nil || s.ID() != req.SessionID || s.BinPath() != bin {
		return RecoveryObservation{}, deny
	}
	owner := s.Executant()
	metadata := s.Metadata()
	info, e := s.GetInfo(ctx)
	_, tenantRecorded := info.Storage["UserTenantId"]
	if e != nil || !tenantRecorded || owner.GetTenantId() != actor.GetTenantId() || owner.GetOpaqueId() != actor.GetOpaqueId() || owner.GetIdp() != actor.GetIdp() || owner.GetType() != actor.GetType() ||
		s.Status() != SessionStatusUploading || s.NodeExists() || s.Chunk() != "" || info.SizeIsDeferred || info.IsPartial || info.IsFinal ||
		metadata["if-none-match"] != "*" || metadata["if-match"] != "" || metadata["if-unmodified-since"] != "" || metadata["expires"] == "" || sessionExpired(metadata, time.Now()) ||
		info.MetaData[recoverySourceKey] != req.SourceSHA256 || s.Size() != req.Size || s.Offset() != req.Offset ||
		s.ProviderID() != req.Destination.GetResourceId().GetStorageId() || s.SpaceID() != req.Destination.GetResourceId().GetSpaceId() ||
		s.NodeParentID() != req.Destination.GetResourceId().GetOpaqueId() || s.Filename() != strings.TrimPrefix(req.Destination.GetPath(), "./") {
		return RecoveryObservation{}, deny
	}
	target, e := c.resolveTarget(ctx, req.Destination, req.Size, metadata)
	if e != nil || target.exists || target.parentID != s.NodeParentID() || target.spaceID != s.SpaceID() || target.name != s.Filename() || target.dir != s.Dir() {
		return RecoveryObservation{}, deny
	}
	f, e := os.OpenFile(bin, os.O_RDWR, 0)
	if e != nil {
		return RecoveryObservation{}, deny
	}
	defer f.Close()
	current, e := f.Stat()
	if e != nil || !current.Mode().IsRegular() || !os.SameFile(before, current) || current.Size() != req.Offset {
		return RecoveryObservation{}, deny
	}
	// Reconcile an actual disk prefix, not an untrusted client offset.
	// Sync errors are not successful durability observations.
	if disk.Fdatasync(f) != nil {
		return RecoveryObservation{}, deny
	}
	hash, e := hashRecoveryReader(ctx, f, req.Offset)
	after, statErr := f.Stat()
	named, nameErr := os.Lstat(bin)
	if e != nil || hash != req.PrefixSHA256 || statErr != nil || nameErr != nil || !os.SameFile(current, after) || !os.SameFile(after, named) || after.Size() != req.Offset || !after.ModTime().Equal(current.ModTime()) || sessionExpired(metadata, time.Now()) || ctx.Err() != nil {
		return RecoveryObservation{}, deny
	}
	if s.NodeID() == "" || s.NodeID() == s.SpaceID() {
		return RecoveryObservation{}, deny
	}
	return RecoveryObservation{SessionID: s.ID(), Resource: &provider.ResourceId{StorageId: s.ProviderID(), SpaceId: s.SpaceID(), OpaqueId: s.NodeID()}, Offset: req.Offset, Size: req.Size, PrefixSHA256: hash, Expires: s.Expires()}, nil
}

func hashRecoveryReader(ctx context.Context, r io.Reader, size int64) (string, error) {
	if size < 0 || size > maxRecoveryBytes {
		return "", errtypes.BadRequest("invalid recoverable upload length")
	}
	h := sha256.New()
	n, e := io.Copy(h, io.LimitReader(r, size+1))
	if e != nil {
		return "", e
	}
	if n != size || ctx.Err() != nil {
		return "", errtypes.ChecksumMismatch("recoverable upload length changed")
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
func hashRecoveryFile(ctx context.Context, path string, size int64) (string, error) {
	f, e := os.Open(path)
	if e != nil {
		return "", e
	}
	defer f.Close()
	return hashRecoveryReader(ctx, f, size)
}
