// SPDX-License-Identifier: Apache-2.0
package decomposedfs

import (
	"bytes"
	"crypto/sha256"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"
	"time"

	provider "github.com/cs3org/go-cs3apis/cs3/storage/provider/v1beta1"
	"github.com/golang-jwt/jwt/v5"
	"github.com/opencloud-eu/reva/v3/internal/http/services/datagateway"
	"github.com/opencloud-eu/reva/v3/pkg/rhttp/datatx/manager/simple"
	"github.com/opencloud-eu/reva/v3/pkg/upload"
	"github.com/rs/zerolog"
)

func TestExclusiveHTTPGatewayLifecycle(t *testing.T) {
	ctx, f, space, _ := exclusiveFixture(t)
	log := zerolog.Nop()
	dir := t.TempDir()
	store := upload.NewFileStore(dir, upload.TokenOptions{}, &log)
	if err := store.Setup(); err != nil {
		t.Fatal(err)
	}
	coord := upload.NewCoordinator(f, store, "", nil)
	tx, err := simple.New(nil, nil, nil, &log)
	if err != nil {
		t.Fatal(err)
	}
	h, err := tx.Handler(coord, f)
	if err != nil {
		t.Fatal(err)
	}
	storageServer := httptest.NewServer(h)
	defer storageServer.Close()
	secret := "synthetic-fixture-only-key"
	gateway, err := datagateway.New(map[string]interface{}{"transfer_shared_secret": secret, "timeout": 5}, &log)
	if err != nil {
		t.Fatal(err)
	}
	defer gateway.Close()
	server := httptest.NewServer(gateway.Handler())
	defer server.Close()
	client := server.Client()
	client.Timeout = 10 * time.Second
	dest := &provider.Reference{ResourceId: &provider.ResourceId{SpaceId: space, OpaqueId: space}, Path: "http-fixture"}
	data := [][]byte{[]byte("alpha"), []byte("bravo")}
	tokens := make([]string, 2)
	nodes := make([]string, 2)
	for i := range tokens {
		ids, err := coord.InitiateUpload(ctx, dest, 5, map[string]string{"if-none-match": "*", "providerID": "fixture"})
		if err != nil {
			t.Fatal(err)
		}
		session, err := store.Get(ctx, ids["simple"])
		if err != nil {
			t.Fatal(err)
		}
		nodes[i] = session.NodeID()
		claims := jwt.MapClaims{"scope": "simple-upload", "target": storageServer.URL + "/" + ids["simple"], "aud": []string{"reva"}, "iat": time.Now().Add(-time.Second).Unix(), "exp": time.Now().Add(time.Minute).Unix()}
		tokens[i], err = jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
		if err != nil {
			t.Fatal(err)
		}
	}
	request := func(token string, body []byte) (int, error) {
		req, err := http.NewRequest("PUT", server.URL+"/transfer", bytes.NewReader(body))
		if err != nil {
			return 0, err
		}
		req.Header.Set(datagateway.TokenTransportHeader, token)
		resp, err := client.Do(req)
		if err != nil {
			return 0, err
		}
		defer resp.Body.Close()
		_, err = io.Copy(io.Discard, resp.Body)
		return resp.StatusCode, err
	}
	if status, err := request("invalid", data[0]); status != 403 || err != nil {
		t.Fatalf("invalid token %d %v", status, err)
	}
	if status, err := request(tokens[0], []byte("too-long")); status != 400 || err != nil {
		t.Fatalf("wrong length %d %v", status, err)
	}
	type result struct {
		i, status int
		err       error
	}
	out := make(chan result, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range tokens {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			status, err := request(tokens[i], data[i])
			out <- result{i, status, err}
		}(i)
	}
	close(start)
	wg.Wait()
	close(out)
	wins, collisions := 0, 0
	for r := range out {
		if r.err != nil {
			t.Fatal(r.err)
		}
		switch r.status {
		case 200:
			wins++
			id, hash := readExclusiveFixture(t, ctx, f, space, "http-fixture")
			if id != nodes[r.i] || hash != sha256.Sum256(data[r.i]) {
				t.Fatal("winner mismatch")
			}
		case 412:
			collisions++
		default:
			t.Fatalf("unexpected status %d", r.status)
		}
	}
	if wins != 1 || collisions != 1 {
		t.Fatalf("wins=%d collisions=%d", wins, collisions)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("session residue %d %v", len(entries), err)
	}
}
