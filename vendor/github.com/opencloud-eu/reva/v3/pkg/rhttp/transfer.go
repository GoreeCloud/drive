// SPDX-License-Identifier: Apache-2.0
package rhttp

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// TransferClaims extends the existing Reva JWT with a signed method scope.
// Only these existing transfer operations are admitted. No legacy unscoped
// token can grant an operation by default.
type TransferClaims struct {
	jwt.RegisteredClaims
	Target string `json:"target"`
	Scope  string `json:"scope"`
}

const (
	TransferRead         = "read"
	TransferSimpleUpload = "simple-upload"
	TransferTusUpload    = "tus-upload"
)

var errTransfer = errors.New("invalid transfer capability")

func UploadTransferScope(protocol string) (string, error) {
	switch protocol {
	case "simple":
		return TransferSimpleUpload, nil
	case "tus":
		return TransferTusUpload, nil
	default:
		return "", errTransfer
	}
}
func (c *TransferClaims) Allows(method string) bool {
	switch c.Scope {
	case TransferRead:
		return method == http.MethodGet || method == http.MethodHead
	case TransferSimpleUpload:
		return method == http.MethodPut
	case TransferTusUpload:
		return method == http.MethodHead || method == http.MethodPatch || method == http.MethodDelete
	default:
		return false
	}
}

// SignTransfer uses the existing HS256 transfer protocol, claims and key.
func SignTransfer(target, scope, secret string, expires time.Time) (string, error) {
	if target == "" || secret == "" || !expires.After(time.Now()) {
		return "", errTransfer
	}
	switch scope {
	case TransferRead, TransferSimpleUpload, TransferTusUpload:
	default:
		return "", errTransfer
	}
	c := TransferClaims{RegisteredClaims: jwt.RegisteredClaims{
		Audience: jwt.ClaimStrings{"reva"}, IssuedAt: jwt.NewNumericDate(time.Now()), ExpiresAt: jwt.NewNumericDate(expires),
	}, Target: target, Scope: scope}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, c).SignedString([]byte(secret))
}

// VerifyTransfer is shared by both transfer entry points; reject override
// headers before forwarding so the effective method cannot diverge from the
// authorized method. Verify signature before trusting any target or scope.
func VerifyTransfer(token, secret string, r *http.Request) (*TransferClaims, error) {
	if token == "" || secret == "" || r == nil || len(token) > 16384 {
		return nil, errTransfer
	}
	for k := range r.Header {
		if strings.EqualFold(k, "X-HTTP-Method-Override") || strings.EqualFold(k, "X-Method-Override") || strings.EqualFold(k, "X-HTTP-Method") {
			return nil, errTransfer
		}
	}
	claims := &TransferClaims{}
	j, err := jwt.ParseWithClaims(token, claims, func(*jwt.Token) (interface{}, error) { return []byte(secret), nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithAudience("reva"), jwt.WithExpirationRequired(), jwt.WithIssuedAt())
	if err != nil || j == nil || !j.Valid || claims.IssuedAt == nil || claims.Target == "" || !claims.Allows(r.Method) {
		return nil, errTransfer
	}
	// Download routing must be bound to the signed target. In particular,
	// the storage download handler interprets a filename query as a path.
	// Legacy upload query metadata is a separate contract.
	if claims.Scope == TransferRead && (r.URL == nil || r.URL.RawQuery != "" || r.URL.ForceQuery) {
		return nil, errTransfer
	}
	return claims, nil
}
