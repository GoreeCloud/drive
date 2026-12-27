// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	viewerRole = "b1e2218d-eef8-4d4c-b82d-0f1a1b48f3b5"
	// Roles for a whole space.
	viewerSpaceRole = "a8d5fe5e-96e3-418d-825b-534dbdf22b99"
	spaceEditorRole = "58c63c02-1d89-4572-916a-870abc5a1b7d"
	managerRole     = "312c0871-5ef7-4b3a-85b6-0e4074c64049"
	denied          = "denied"
)

type probe struct {
	dir, base string
	client    http.Client
	failures  int
}

type response struct {
	status int
	header http.Header
	body   []byte
}

// state is what the seed phase hands to a later verify phase.
type state struct {
	AliceID, AliceDrive, BobID string
}

func runProbe(dir, base, phase string) error {
	p := &probe{dir: dir, base: base, client: http.Client{
		Timeout:       60 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	if err := p.ready(); err != nil {
		return err
	}
	switch phase {
	case "seed":
		p.refusals()
		p.accounts()
		p.storage()
	case "verify":
		p.refusals()
		p.persisted()
	case "program":
		p.program()
	case "trash":
		p.trash()
	default:
		return fmt.Errorf("unknown phase %q", phase)
	}
	if p.failures > 0 {
		return fmt.Errorf("%d checks failed", p.failures)
	}
	return nil
}

// do sends a request as the named identity; an empty name sends none.
func (p *probe) do(as, method, path string, body []byte, headers ...string) response {
	req, err := http.NewRequest(method, p.base+path, bytes.NewReader(body))
	if err != nil {
		return response{body: []byte(err.Error())}
	}
	if as != "" {
		token, err := os.ReadFile(filepath.Join(p.dir, as+".jwt"))
		if err != nil {
			return response{body: []byte(err.Error())}
		}
		req.Header.Set("Authorization", "Bearer "+string(token))
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := p.client.Do(req)
	if err != nil {
		return response{body: []byte(err.Error())}
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return response{body: []byte(err.Error())}
	}
	return response{res.StatusCode, res.Header, data}
}

func (p *probe) check(name string, ok bool, r response) {
	result := "ok  "
	if !ok {
		result = "FAIL"
		p.failures++
	}
	fmt.Printf("%s %s (status %d)\n", result, name, r.status)
	if !ok {
		fmt.Printf("     %.300q\n", r.body)
	}
}

func (p *probe) status(name string, r response, want ...int) bool {
	ok := slices.Contains(want, r.status)
	p.check(name, ok, r)
	return ok
}

// ready waits until an authenticated request reaches storage.
func (p *probe) ready() error {
	var last response
	for range 90 {
		if last = p.do("admin", "GET", "/graph/v1.0/me/drives", nil); last.status == http.StatusOK {
			return nil
		}
		time.Sleep(time.Second)
	}
	return fmt.Errorf("backend did not become ready, last status %d: %.300q", last.status, last.body)
}

// refusals must hold in every phase.
func (p *probe) refusals() {
	p.status("status is public", p.do("", "GET", "/status.php", nil), 200)
	r := p.do("", "GET", "/.well-known/openid-configuration", nil)
	p.check("discovery names the external provider", r.status == 200 && bytes.Contains(r.body, []byte(`"issuer":"https://id.fixture.test:8443"`)), r)

	for _, target := range [][2]string{
		{"GET", "/graph/v1.0/me"},
		{"GET", "/graph/v1.0/users"},
		{"PROPFIND", "/dav/spaces/"},
		{"PROPFIND", "/remote.php/dav/files/admin"},
		{"PUT", "/dav/spaces/anonymous.txt"},
		{"GET", "/ocs/v1.php/cloud/user"},
		{"GET", "/archiver"},
	} {
		p.status("anonymous "+target[0]+" "+target[1]+" refused", p.do("", target[0], target[1], nil), 401)
	}
	p.status("password sign-in refused", p.do("", "GET", "/graph/v1.0/me", nil, "Authorization", "Basic YWRtaW46YWRtaW4="), 401)
	for _, name := range []string{"bad-audience", "bad-issuer", "bad-expired", "bad-signature", "bad-unsigned"} {
		p.status(name+" token refused", p.do(name, "GET", "/graph/v1.0/me", nil), 401)
	}
	p.status("identity without a role refused", p.do("norole", "GET", "/graph/v1.0/me", nil), 403)
	for _, path := range []string{"/", "/konnect/v1/token", "/signin/v1/identifier", "/ocm/shares", "/wopi/files/x", "/auth-app/tokens"} {
		r := p.do("", "GET", path, nil)
		p.check("unselected "+path+" is not served", r.status >= 400, r)
	}
}

func (p *probe) accounts() {
	p.status("alice signs in", p.do("alice", "GET", "/graph/v1.0/me", nil), 200)
	p.status("bob signs in", p.do("bob", "GET", "/graph/v1.0/me", nil), 200)
	r := p.do("admin", "GET", "/graph/v1.0/users", nil)
	p.check("administrator lists both accounts", r.status == 200 && bytes.Contains(r.body, []byte("1a-alice")) && bytes.Contains(r.body, []byte("2b-bob")), r)
	p.check("refused identity left no account", r.status == 200 && !bytes.Contains(r.body, []byte("3c-norole")), r)
	p.status("alice cannot create accounts", p.do("alice", "POST", "/graph/v1.0/users",
		[]byte(`{"displayName":"x","onPremisesSamAccountName":"mallory","mail":"m@fixture.test","passwordProfile":{"password":"Fixture-0-only"}}`),
		"Content-Type", "application/json"), 401, 403)
}

func content() []byte { return bytes.Repeat([]byte("GoreeCloud Drive synthetic content\n"), 300_000) } // 10.5 MB

func (p *probe) identity(name string) (string, string, error) {
	var me struct{ ID string }
	if err := json.Unmarshal(p.do(name, "GET", "/graph/v1.0/me", nil).body, &me); err != nil || me.ID == "" {
		return "", "", errors.Join(errors.New("no account id for "+name), err)
	}
	var drives struct {
		Value []struct{ ID, DriveType string }
	}
	if err := json.Unmarshal(p.do(name, "GET", "/graph/v1.0/me/drives", nil).body, &drives); err != nil {
		return "", "", err
	}
	for _, d := range drives.Value {
		if d.DriveType == "personal" {
			return me.ID, d.ID, nil
		}
	}
	return "", "", errors.New("no personal space for " + name)
}

// download retries while the backend still processes a finished upload, which
// it reports as 425 Too Early.
func (p *probe) download(as, path string) response {
	r := p.do(as, "GET", path, nil)
	for i := 0; i < 60 && r.status == http.StatusTooEarly; i++ {
		time.Sleep(500 * time.Millisecond)
		r = p.do(as, "GET", path, nil)
	}
	return r
}

func dav(drive, path string) string { return "/dav/spaces/" + url.PathEscape(drive) + path }

func (p *probe) storage() {
	aliceID, aliceDrive, err := p.identity("alice")
	p.check("alice has a personal space", err == nil, response{body: fmt.Append(nil, err)})
	bobID, _, bobErr := p.identity("bob")
	p.check("bob has a personal space", bobErr == nil, response{body: fmt.Append(nil, bobErr)})
	if err != nil || bobErr != nil {
		return
	}

	report := dav(aliceDrive, "/folder/report.txt")
	p.status("create folder", p.do("alice", "MKCOL", dav(aliceDrive, "/folder"), nil), 201)
	p.status("upload", p.do("alice", "PUT", report, content()), 201)
	r := p.download("alice", report)
	p.check("download is identical", r.status == 200 && bytes.Equal(r.body, content()), r)
	p.status("create-only upload keeps the existing file", p.do("alice", "PUT", report, []byte("x"), "If-None-Match", "*"), 412)
	p.status("stale conditional upload refused", p.do("alice", "PUT", report, []byte("x"), "If-Match", `"stale"`), 412)
	p.isolated(aliceDrive, report)
	p.contention(aliceDrive)

	// Invitation, read-only scope and revocation.
	r = p.do("alice", "PROPFIND", dav(aliceDrive, "/folder"), []byte(`<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><oc:fileid/></d:prop></d:propfind>`), "Depth", "0")
	_, rest, _ := strings.Cut(string(r.body), "<oc:fileid>")
	folderID, _, found := strings.Cut(rest, "</oc:fileid>")
	p.check("folder has an identifier", found, r)
	item := "/graph/v1beta1/drives/" + url.PathEscape(aliceDrive) + "/items/" + url.PathEscape(folderID)
	invite := fmt.Appendf(nil, `{"recipients":[{"objectId":%q,"@libre.graph.recipient.type":"user"}],"roles":[%q]}`, bobID, viewerRole)
	r = p.do("bob", "POST", item+"/invite", invite, "Content-Type", "application/json")
	p.check("bob cannot invite himself", r.status >= 400 && r.status < 500, r)
	r = p.do("alice", "POST", item+"/invite", invite, "Content-Type", "application/json")
	var granted struct{ Value []struct{ ID string } }
	_ = json.Unmarshal(r.body, &granted)
	if p.check("alice invites bob as viewer", r.status == 200 && len(granted.Value) == 1, r); len(granted.Value) == 1 {
		shared := dav(folderID, "/report.txt")
		r = p.do("bob", "GET", shared, nil)
		p.check("viewer reads the shared file", r.status == 200 && bytes.Equal(r.body, content()), r)
		p.status("viewer cannot overwrite", p.do("bob", "PUT", shared, []byte("x")), 403)
		p.status("viewer cannot delete", p.do("bob", "DELETE", shared, nil), 403, 404)
		p.status("revoke", p.do("alice", "DELETE", item+"/permissions/"+url.PathEscape(granted.Value[0].ID), nil), 204)
		p.status("revoked viewer is refused", p.do("bob", "GET", shared, nil), 403, 404)
	}

	// Without a configured program account nobody gets into a whole personal space.
	r = p.do("alice", "POST", root(aliceDrive)+"/invite", member(bobID, spaceEditorRole), "Content-Type", "application/json")
	p.check("nobody is let into a whole personal space", r.status >= 400 && r.status < 500, r)

	// Public links are not part of the selection.
	r = p.do("alice", "POST", item+"/createLink", []byte(`{"type":"view","password":"Fixture-0-only"}`), "Content-Type", "application/json")
	p.check("public link creation refused", r.status >= 400 && r.status < 500, r)

	data, err := json.Marshal(state{aliceID, aliceDrive, bobID})
	if err == nil {
		err = os.WriteFile(filepath.Join(p.dir, "state.json"), data, 0o600)
	}
	p.check("record state", err == nil, response{body: fmt.Append(nil, err)})
}

// contention starts several uploads of one new name the way the clients do, then
// delivers all of them at once: exactly one may create the file.
func (p *probe) contention(drive string) {
	const writers, name = 8, "contended.txt"
	var drives struct {
		Value []struct {
			ID   string
			Root struct{ ID string }
		}
	}
	r := p.do("alice", "GET", "/graph/v1.0/me/drives", nil)
	_ = json.Unmarshal(r.body, &drives)
	session := ""
	for _, d := range drives.Value {
		if d.ID == drive {
			session = "/graph/v1.0/drives/" + url.PathEscape(drive) + "/items/" + url.PathEscape(d.Root.ID) + "/createUploadSession"
		}
	}
	p.check("space has a root", session != "", r)
	begin := func(as string, size int) response {
		return p.do(as, "POST", session, fmt.Appendf(nil, `{"item":{"name":%q,"fileSize":%d,"@microsoft.graph.conflictBehavior":"fail"}}`, name, size),
			"Content-Type", "application/json", "If-None-Match", "*")
	}
	p.status("bob cannot start an upload into alice's space", begin("bob", 10), 403, 404)

	data, targets := make([][]byte, writers), make([]string, writers)
	started := 0
	for i := range writers {
		data[i] = bytes.Repeat([]byte{byte('a' + i)}, 64<<10+i)
		r = begin("alice", len(data[i]))
		var receipt struct{ UploadURL string }
		_ = json.Unmarshal(r.body, &receipt)
		if targets[i] = receipt.UploadURL; r.status == 200 && strings.HasPrefix(targets[i], "/data/") {
			started++
		}
	}
	p.check("every writer may start", started == writers, r)
	if started != writers {
		return
	}
	results, start := make([]response, writers), make(chan struct{})
	var wg sync.WaitGroup
	for i := range writers {
		wg.Go(func() {
			<-start
			results[i] = p.do("", "PATCH", targets[i], data[i], "Tus-Resumable", "1.0.0", "Upload-Offset", "0", "Content-Type", "application/offset+octet-stream")
		})
	}
	close(start)
	wg.Wait()
	winner, wins, refusals := 0, 0, 0
	for i, r := range results {
		switch {
		case r.status == 204:
			winner = i
			wins++
		case r.status >= 400 && r.status < 500:
			refusals++
		}
	}
	p.check("exactly one of the simultaneous uploads succeeds", wins == 1 && refusals == writers-1, results[0])
	r = p.download("alice", dav(drive, "/"+name))
	p.check("the file is the one of the successful upload", r.status == 200 && bytes.Equal(r.body, data[winner]), r)
	p.status("a later upload of the same name is refused", begin("alice", 10), 412)
}

// isolated checks that another user can neither see nor change alice's data.
func (p *probe) isolated(aliceDrive, report string) {
	p.status("bob cannot read alice's file", p.do("bob", "GET", report, nil), 403, 404)
	p.status("bob cannot overwrite alice's file", p.do("bob", "PUT", report, []byte("x")), 403, 404, 409)
	p.status("bob cannot delete alice's file", p.do("bob", "DELETE", report, nil), 403, 404)
	p.status("bob cannot list alice's space", p.do("bob", "PROPFIND", dav(aliceDrive, "/"), nil), 403, 404)
	r := p.do("bob", "GET", "/graph/v1.0/me/drives", nil)
	p.check("bob does not see alice's space", r.status == 200 && !bytes.Contains(r.body, []byte(aliceDrive)), r)
	r = p.do("alice", "GET", report, nil)
	p.check("alice's file is unchanged", r.status == 200 && bytes.Equal(r.body, content()), r)
}

func root(drive string) string { return "/graph/v1beta1/drives/" + url.PathEscape(drive) + "/root" }

func member(id, role string) []byte {
	return fmt.Appendf(nil, `{"recipients":[{"objectId":%q,"@libre.graph.recipient.type":"user"}],"roles":[%q]}`, id, role)
}

// program runs with bob configured as a program account: alice lets him into her whole
// space and ends that again. He works there, but can not let anybody in and can not
// delete for good.
func (p *probe) program() {
	aliceID, drive, err := p.identity("alice")
	bobID, own, bobErr := p.identity("bob")
	p.check("both accounts are available", err == nil && bobErr == nil, response{body: fmt.Append(nil, err, bobErr)})
	report, trash, kind := dav(drive, "/folder/report.txt"), "/dav/spaces/trash-bin/"+url.PathEscape(drive), []string{"Content-Type", "application/json"}
	p.isolated(drive, report)
	refused := func(name string, r response) { p.check(name, r.status >= 400 && r.status < 500, r) }
	r := p.do("alice", "GET", "/graph/v1beta1/me/drive/programs", nil)
	p.check("alice is told which program she can let in", r.status == 200 && bytes.Contains(r.body, []byte(bobID)) && bytes.Contains(r.body, []byte(`"displayName"`)), r)
	r = p.do("bob", "GET", "/graph/v1beta1/me/drive/programs", nil)
	p.check("the program is offered nobody", r.status == 200 && !bytes.Contains(r.body, []byte(bobID)), r)
	refused("the program cannot let itself in", p.do("bob", "POST", root(drive)+"/invite", member(bobID, spaceEditorRole), kind...))
	refused("the program cannot become a manager", p.do("alice", "POST", root(drive)+"/invite", member(bobID, managerRole), kind...))
	refused("another person is not let into the program's space", p.do("bob", "POST", root(own)+"/invite", member(aliceID, spaceEditorRole), kind...))
	r = p.do("alice", "POST", root(drive)+"/invite", member(bobID, spaceEditorRole), kind...)
	var granted struct{ Value []struct{ ID string } }
	_ = json.Unmarshal(r.body, &granted)
	p.check("alice lets the program into her whole space", r.status == 200 && len(granted.Value) == 1, r)
	if len(granted.Value) != 1 {
		return
	}
	r = p.do("alice", "GET", root(drive)+"/permissions", nil)
	p.check("alice sees who can open it", r.status == 200 && bytes.Contains(r.body, []byte(bobID)), r)

	r = p.do("bob", "GET", report, nil)
	p.check("the program reads", r.status == 200 && bytes.Equal(r.body, content()), r)
	p.status("the program lists the top", p.do("bob", "PROPFIND", dav(drive, "/"), nil, "Depth", "1"), 207)
	p.status("the program creates a file at the top", p.do("bob", "PUT", dav(drive, "/program.txt"), []byte("one")), 201)
	r = p.download("bob", dav(drive, "/program.txt"))
	p.check("the program reads its file", r.status == 200 && string(r.body) == "one", r)
	p.status("the program creates a folder at the top", p.do("bob", "MKCOL", dav(drive, "/program"), nil), 201)
	p.status("the program moves", p.do("bob", "MOVE", dav(drive, "/program.txt"), nil, "Destination", "https://"+driveHost+dav(drive, "/program/moved.txt"), "Overwrite", "F"), 201)
	p.status("the program deletes", p.do("bob", "DELETE", dav(drive, "/program"), nil), 204)

	refused("the program cannot let anybody in", p.do("bob", "POST", root(drive)+"/invite", member(bobID, viewerSpaceRole), kind...))
	refused("the program cannot change its rights", p.do("bob", "PATCH", root(drive)+"/permissions/"+url.PathEscape(granted.Value[0].ID), fmt.Appendf(nil, `{"roles":[%q]}`, managerRole), kind...))
	refused("alice cannot make it a manager later", p.do("alice", "PATCH", root(drive)+"/permissions/"+url.PathEscape(granted.Value[0].ID), fmt.Appendf(nil, `{"roles":[%q]}`, managerRole), kind...))
	refused("the program cannot empty the trash", p.do("bob", "DELETE", trash, nil))
	r = p.do("alice", "PROPFIND", trash, nil, "Depth", "1")
	p.check("alice finds the deleted folder in her trash", r.status == 207 && bytes.Contains(r.body, []byte("program")), r)

	p.status("alice ends the access", p.do("alice", "DELETE", root(drive)+"/permissions/"+url.PathEscape(granted.Value[0].ID), nil), 204)
	p.isolated(drive, report)
	r = p.do("alice", "GET", root(drive)+"/permissions", nil)
	p.check("alice sees that nobody else can open it", r.status == 200 && !bytes.Contains(r.body, []byte(bobID)), r)
	p.status("alice still changes her space", p.do("alice", "PUT", dav(drive, "/after.txt"), []byte("x")), 201)
	p.status("alice empties her trash", p.do("alice", "DELETE", trash, nil), 204)
}

// trash leaves three things in the trash of alice, for a check of what goes by itself.
func (p *probe) trash() {
	_, drive, err := p.identity("alice")
	p.check("alice has her space", err == nil, response{body: fmt.Append(nil, err)})
	for _, name := range []string{"/old one.txt", "/old two.txt", "/old folder"} {
		if strings.HasSuffix(name, ".txt") {
			p.status("alice makes"+name, p.do("alice", "PUT", dav(drive, strings.ReplaceAll(name, " ", "%20")), []byte("old")), 201)
		} else {
			p.status("alice makes"+name, p.do("alice", "MKCOL", dav(drive, strings.ReplaceAll(name, " ", "%20")), nil), 201)
		}
		p.status("alice deletes"+name, p.do("alice", "DELETE", dav(drive, strings.ReplaceAll(name, " ", "%20")), nil), 204)
	}
}

func (p *probe) persisted() {
	var want state
	data, err := os.ReadFile(filepath.Join(p.dir, "state.json"))
	if err == nil {
		err = json.Unmarshal(data, &want)
	}
	p.check("recorded state is available", err == nil, response{body: fmt.Append(nil, err)})
	aliceID, aliceDrive, err := p.identity("alice")
	p.check("alice keeps her account and space", err == nil && aliceID == want.AliceID && aliceDrive == want.AliceDrive, response{body: fmt.Append(nil, err)})
	bobID, _, err := p.identity("bob")
	p.check("bob keeps his account", err == nil && bobID == want.BobID, response{body: fmt.Append(nil, err)})
	p.isolated(want.AliceDrive, dav(want.AliceDrive, "/folder/report.txt"))
}
