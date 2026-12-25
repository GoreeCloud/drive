// SPDX-License-Identifier: Apache-2.0
package driveintegrity

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"
)

const abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"

func TestDigest(t *testing.T) {
	for _, tc := range []struct {
		input, want string
		limit       int64
	}{
		{"abc", abc, 3},
		{"", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", 1},
	} {
		r, err := Digest(context.Background(), strings.NewReader(tc.input), tc.limit)
		if err != nil || r.SHA256 != tc.want || r.Bytes != int64(len(tc.input)) {
			t.Fatalf("digest=%+v error=%v", r, err)
		}
	}
}

func TestLimitReadsOnlyOneExtraByte(t *testing.T) {
	input := strings.NewReader("abcdefgh")
	r, err := Digest(context.Background(), input, 3)
	if !errors.Is(err, ErrLimit) || r != (Result{}) || input.Len() != 4 {
		t.Fatalf("result=%+v error=%v unread=%d", r, err, input.Len())
	}
}

func TestVerify(t *testing.T) {
	for _, expected := range []string{abc, strings.ToUpper(abc)} {
		r, err := Verify(context.Background(), strings.NewReader("abc"), 3, expected)
		if err != nil || r.SHA256 != abc || r.Bytes != 3 {
			t.Fatalf("result=%+v error=%v", r, err)
		}
	}
	if r, err := Verify(context.Background(), strings.NewReader("abd"), 3, abc); !errors.Is(err, ErrMismatch) || r != (Result{}) {
		t.Fatalf("mismatch accepted: %+v %v", r, err)
	}
}

func TestInvalidDigestDoesNotRead(t *testing.T) {
	for _, expected := range []string{"", "abc", strings.Repeat("z", 64), abc + " "} {
		input := strings.NewReader("abc")
		r, err := Verify(context.Background(), input, 3, expected)
		if !errors.Is(err, ErrDigest) || r != (Result{}) || input.Len() != 3 {
			t.Fatalf("invalid digest: %+v %v", r, err)
		}
	}
}

func TestInvalidLimitDoesNotRead(t *testing.T) {
	for _, limit := range []int64{-1, 0, MaxBytes + 1} {
		input := strings.NewReader("abc")
		r, err := Digest(context.Background(), input, limit)
		if err == nil || r != (Result{}) || input.Len() != 3 {
			t.Fatalf("invalid limit accepted: %+v %v", r, err)
		}
	}
}

type failReader struct{}

func (failReader) Read(p []byte) (int, error) { copy(p, "abc"); return 3, io.ErrUnexpectedEOF }

type stalledReader struct{}

func (stalledReader) Read([]byte) (int, error) { return 0, nil }

func TestReadFailures(t *testing.T) {
	for _, tc := range []struct {
		reader io.Reader
		want   error
	}{{failReader{}, io.ErrUnexpectedEOF}, {stalledReader{}, io.ErrNoProgress}} {
		r, err := Digest(context.Background(), tc.reader, 1024)
		if !errors.Is(err, tc.want) || r != (Result{}) {
			t.Fatalf("result=%+v error=%v", r, err)
		}
	}
}

func TestCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	input := strings.NewReader("abc")
	r, err := Digest(ctx, input, 3)
	if !errors.Is(err, context.Canceled) || r != (Result{}) || input.Len() != 3 {
		t.Fatalf("result=%+v error=%v", r, err)
	}
}

type cancelReader struct{ cancel context.CancelFunc }

func (r cancelReader) Read(p []byte) (int, error) { r.cancel(); copy(p, "abc"); return 3, io.EOF }

func TestCancellationDuringRead(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r, err := Digest(ctx, cancelReader{cancel}, 3)
	if !errors.Is(err, context.Canceled) || r != (Result{}) {
		t.Fatalf("result=%+v error=%v", r, err)
	}
}

func TestMultiChunk(t *testing.T) {
	input := bytes.Repeat([]byte("abc"), 50000)
	r, err := Digest(context.Background(), bytes.NewReader(input), int64(len(input)))
	if err != nil || r.Bytes != int64(len(input)) {
		t.Fatalf("result=%+v error=%v", r, err)
	}
	if _, err := Verify(context.Background(), bytes.NewReader(input), int64(len(input)), r.SHA256); err != nil {
		t.Fatal(err)
	}
}
