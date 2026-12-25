// SPDX-License-Identifier: Apache-2.0

package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"html/template"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	driveHost   = "drive.fixture.test"
	driveOrigin = "https://" + driveHost
	redirectURI = driveOrigin + "/explorer.html"
	// The Android app is called back through an address that only the phone knows.
	appRedirectURI = "com.goreecloud.drive:/signed-in"
	// Short enough that the browser rehearsal observes a renewal.
	browserTokenLifetime = 20 * time.Second
)

var loginPage = template.Must(template.New("login").Parse(`<!doctype html><title>Fixture sign-in</title>
<form method="post" action="/login?{{.Query}}">{{range .Names}}<button name="user" value="{{.}}">{{.}}</button>{{end}}
<button name="user" value="">Cancel</button></form>`))

// grant is an issued authorization code or refresh token.
type grant struct {
	user, challenge, nonce, redirect string
	expires                          time.Time
}

// browserFlow implements just enough of the authorization code flow with PKCE,
// strictly, to rehearse the browser client.
type browserFlow struct {
	mu     sync.Mutex
	grants map[string]grant
	mint   func(user string, change jwt.MapClaims) (string, error)
}

func (f *browserFlow) register(mux *http.ServeMux) {
	f.grants = map[string]grant{}
	mux.HandleFunc("GET /authorize", f.authorize)
	mux.HandleFunc("POST /login", f.login)
	mux.HandleFunc("POST /token", f.token)
	// RFC 7009: an unknown token is no error.
	mux.HandleFunc("POST /revoke", func(w http.ResponseWriter, r *http.Request) {
		if r.PostFormValue("client_id") != audience {
			http.Error(w, "invalid client", http.StatusUnauthorized)
			return
		}
		f.take("refresh-", r.PostFormValue("token"))
	})
	mux.HandleFunc("GET /logout", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("client_id") != audience || q.Get("post_logout_redirect_uri") != redirectURI || len(q) != 2 {
			http.Error(w, "invalid sign-out request", http.StatusBadRequest)
			return
		}
		http.Redirect(w, r, redirectURI, http.StatusFound)
	})
}

func (f *browserFlow) issue(prefix string, g grant) string {
	value := prefix + rand.Text()
	f.mu.Lock()
	defer f.mu.Unlock()
	f.grants[value] = g
	return value
}

// take returns a grant once.
func (f *browserFlow) take(prefix, value string) (grant, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	g, ok := f.grants[value]
	delete(f.grants, value)
	return g, ok && strings.HasPrefix(value, prefix) && time.Now().Before(g.expires)
}

func validAuthorization(q url.Values) bool {
	return q.Get("response_type") == "code" && q.Get("client_id") == audience && (q.Get("redirect_uri") == redirectURI || q.Get("redirect_uri") == appRedirectURI) &&
		q.Get("code_challenge_method") == "S256" && len(q.Get("code_challenge")) == 43 &&
		len(q.Get("state")) >= 32 && len(q.Get("nonce")) >= 32 && slices.Contains(strings.Fields(q.Get("scope")), "openid")
}

func (f *browserFlow) authorize(w http.ResponseWriter, r *http.Request) {
	if !validAuthorization(r.URL.Query()) {
		http.Error(w, "invalid authorization request", http.StatusBadRequest)
		return
	}
	names := make([]string, 0, len(identities))
	for name := range identities {
		names = append(names, name)
	}
	slices.Sort(names)
	_ = loginPage.Execute(w, map[string]any{"Query": template.URL(r.URL.RawQuery), "Names": names})
}

func (f *browserFlow) login(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if !validAuthorization(q) {
		http.Error(w, "invalid authorization request", http.StatusBadRequest)
		return
	}
	answer := url.Values{"state": {q.Get("state")}}
	user := r.PostFormValue("user")
	if _, ok := identities[user]; ok {
		answer.Set("code", f.issue("code-", grant{user, q.Get("code_challenge"), q.Get("nonce"), q.Get("redirect_uri"), time.Now().Add(time.Minute)}))
	} else {
		answer.Set("error", "access_denied")
	}
	http.Redirect(w, r, q.Get("redirect_uri")+"?"+answer.Encode(), http.StatusSeeOther)
}

func (f *browserFlow) token(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", driveOrigin)
	w.Header().Set("Cache-Control", "no-store")
	refuse := func() {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
	}
	if r.PostFormValue("client_id") != audience {
		refuse()
		return
	}
	var g grant
	var ok bool
	switch r.PostFormValue("grant_type") {
	case "authorization_code":
		g, ok = f.take("code-", r.PostFormValue("code"))
		sum := sha256.Sum256([]byte(r.PostFormValue("code_verifier")))
		challenge := base64.RawURLEncoding.EncodeToString(sum[:])
		ok = ok && r.PostFormValue("redirect_uri") == g.redirect && subtle.ConstantTimeCompare([]byte(challenge), []byte(g.challenge)) == 1
	case "refresh_token":
		g, ok = f.take("refresh-", r.PostFormValue("refresh_token"))
		g.nonce = ""
	}
	if !ok {
		refuse()
		return
	}
	now := time.Now()
	times := jwt.MapClaims{"iat": now.Unix(), "exp": now.Add(browserTokenLifetime).Unix(), "jti": rand.Text()}
	access, err := f.mint(g.user, times)
	if err == nil {
		if g.nonce != "" {
			times["nonce"] = g.nonce
		}
		var id string
		if id, err = f.mint(g.user, times); err == nil {
			g.expires = now.Add(time.Hour)
			writeJSON(w, map[string]any{
				"access_token": access, "token_type": "Bearer", "expires_in": int(browserTokenLifetime.Seconds()),
				"id_token": id, "refresh_token": f.issue("refresh-", g),
			})
			return
		}
	}
	http.Error(w, "token", http.StatusInternalServerError)
}
