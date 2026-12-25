// SPDX-License-Identifier: Apache-2.0

package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"maps"
	"math/big"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	audience = "drive-fixture"
	keyID    = "fixture"
)

// identities are the claims of the synthetic users by fixture name. The
// subjects start with a digit, as the subjects of real providers often do.
var identities = map[string]jwt.MapClaims{
	"admin":  {"sub": "0a-admin", "name": "Fixture Admin", "email": "admin@fixture.test", "roles": []string{"driveAdmin"}},
	"alice":  {"sub": "1a-alice", "name": "Fixture Alice", "email": "alice@fixture.test", "roles": []string{"driveUser"}},
	"bob":    {"sub": "2b-bob", "name": "Fixture Bob", "email": "bob@fixture.test", "roles": []string{"driveUser", "unrelated"}},
	"norole": {"sub": "3c-norole", "name": "Fixture Without Role", "email": "norole@fixture.test", "roles": []string{"unrelated"}},
}

func runProvider(dir, host, web string) error {
	issuer := "https://" + host + ":8443"
	cert, ca, err := certificate(host, driveHost)
	if err != nil {
		return err
	}
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return err
	}
	otherKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return err
	}

	now := time.Now()
	token := func(name string, k any, method jwt.SigningMethod, change jwt.MapClaims) (string, error) {
		claims := maps.Clone(identities[name])
		maps.Copy(claims, jwt.MapClaims{"iss": issuer, "aud": audience, "iat": now.Unix(), "exp": now.Add(2 * time.Hour).Unix()})
		maps.Copy(claims, change)
		t := jwt.NewWithClaims(method, claims)
		t.Header["kid"] = keyID
		return t.SignedString(k)
	}
	leaf, err := x509.ParseCertificate(cert.Certificate[0])
	if err != nil {
		return err
	}
	pin := sha256.Sum256(leaf.RawSubjectPublicKeyInfo)
	files := map[string]string{"ca.pem": ca, "spki.txt": base64.StdEncoding.EncodeToString(pin[:])}
	for name := range identities {
		if files[name+".jwt"], err = token(name, key, jwt.SigningMethodRS256, nil); err != nil {
			return err
		}
	}
	for name, bad := range map[string]struct {
		key    any
		method jwt.SigningMethod
		change jwt.MapClaims
	}{
		"bad-audience":  {key, jwt.SigningMethodRS256, jwt.MapClaims{"aud": "another-application"}},
		"bad-issuer":    {key, jwt.SigningMethodRS256, jwt.MapClaims{"iss": "https://other.fixture.test"}},
		"bad-expired":   {key, jwt.SigningMethodRS256, jwt.MapClaims{"iat": now.Add(-2 * time.Hour).Unix(), "exp": now.Add(-time.Hour).Unix()}},
		"bad-signature": {otherKey, jwt.SigningMethodRS256, nil},
		"bad-unsigned":  {jwt.UnsafeAllowNoneSignatureType, jwt.SigningMethodNone, nil},
	} {
		if files[name+".jwt"], err = token("alice", bad.key, bad.method, bad.change); err != nil {
			return err
		}
	}
	for name, content := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
			return err
		}
	}

	b64 := base64.RawURLEncoding.EncodeToString
	documents := map[string]any{
		"/.well-known/openid-configuration": map[string]any{
			"issuer":                                issuer,
			"authorization_endpoint":                issuer + "/authorize",
			"token_endpoint":                        issuer + "/token",
			"userinfo_endpoint":                     issuer + "/userinfo",
			"jwks_uri":                              issuer + "/jwks",
			"end_session_endpoint":                  issuer + "/logout",
			"revocation_endpoint":                   issuer + "/revoke",
			"response_types_supported":              []string{"code"},
			"code_challenge_methods_supported":      []string{"S256"},
			"subject_types_supported":               []string{"public"},
			"id_token_signing_alg_values_supported": []string{"RS256"},
		},
		"/jwks": map[string]any{"keys": []map[string]string{{
			"kty": "RSA", "use": "sig", "alg": "RS256", "kid": keyID,
			"n": b64(key.N.Bytes()), "e": b64(big.NewInt(int64(key.E)).Bytes()),
		}}},
	}
	mux := http.NewServeMux()
	for path, doc := range documents {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, doc) })
	}
	mux.HandleFunc("GET /userinfo", func(w http.ResponseWriter, r *http.Request) {
		raw, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		claims := jwt.MapClaims{}
		_, err := jwt.ParseWithClaims(raw, claims, func(*jwt.Token) (any, error) { return &key.PublicKey, nil },
			jwt.WithValidMethods([]string{"RS256"}), jwt.WithIssuer(issuer), jwt.WithExpirationRequired())
		if err != nil {
			http.Error(w, "invalid token", http.StatusUnauthorized)
			return
		}
		writeJSON(w, claims)
	})
	flow := &browserFlow{mint: func(user string, change jwt.MapClaims) (string, error) {
		return token(user, key, jwt.SigningMethodRS256, change)
	}}
	flow.register(mux)

	if web != "" {
		target, err := url.Parse(web)
		if err != nil {
			return err
		}
		edge := &http.Server{
			Addr:              ":443",
			ReadHeaderTimeout: 5 * time.Second,
			TLSConfig:         &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12},
			Handler: &httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) {
				r.SetURL(target)
				r.Out.Host = r.In.Host
				r.SetXForwarded()
			}},
		}
		go func() { fail(edge.ListenAndServeTLS("", "")) }()
	}

	server := &http.Server{
		Addr:              ":8443",
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
		TLSConfig:         &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12},
	}
	return server.ListenAndServeTLS("", "")
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

// certificate returns a server certificate for hosts and the PEM encoded
// throwaway authority that issued it.
func certificate(hosts ...string) (tls.Certificate, string, error) {
	none := tls.Certificate{}
	caKey, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return none, "", err
	}
	caTemplate := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "Drive fixture authority"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(24 * time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTemplate, caTemplate, &caKey.PublicKey, caKey)
	if err != nil {
		return none, "", err
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return none, "", err
	}
	template := &x509.Certificate{
		SerialNumber: big.NewInt(2), Subject: pkix.Name{CommonName: hosts[0]}, DNSNames: hosts,
		NotBefore: caTemplate.NotBefore, NotAfter: caTemplate.NotAfter,
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, caTemplate, &key.PublicKey, caKey)
	if err != nil {
		return none, "", err
	}
	ca := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caDER}))
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}, ca, nil
}
