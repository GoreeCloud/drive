// SPDX-License-Identifier: Apache-2.0
package driveintegrity

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
)

const (
	DefaultMaxBytes int64 = 1 << 30
	MaxBytes        int64 = 1 << 40
)

var (
	ErrLimit    = errors.New("input exceeds integrity byte limit")
	ErrDigest   = errors.New("expected SHA-256 must contain exactly 64 hexadecimal characters")
	ErrMismatch = errors.New("SHA-256 mismatch")
)

type Result struct {
	SHA256 string
	Bytes  int64
}

// Digest calculates a bounded, streaming SHA-256 digest. The caller owns the
// reader and its lifecycle. Cancellation is checked between reads; a blocked
// reader must be interrupted by its owner.
func Digest(ctx context.Context, input io.Reader, maxBytes int64) (Result, error) {
	if maxBytes < 1 || maxBytes > MaxBytes {
		return Result{}, fmt.Errorf("max bytes must be between 1 and %d", MaxBytes)
	}
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	hash := sha256.New()
	buf := make([]byte, 64*1024)
	limited := &io.LimitedReader{R: input, N: maxBytes + 1}
	var total int64
	emptyReads := 0
	for {
		if err := ctx.Err(); err != nil {
			return Result{}, err
		}
		n, err := limited.Read(buf)
		if n > 0 {
			emptyReads = 0
			total += int64(n)
			if total > maxBytes {
				return Result{}, ErrLimit
			}
			_, _ = hash.Write(buf[:n])
		} else if err == nil {
			emptyReads++
			if emptyReads >= 100 {
				return Result{}, io.ErrNoProgress
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return Result{}, fmt.Errorf("read integrity input: %w", err)
		}
	}
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	return Result{SHA256: hex.EncodeToString(hash.Sum(nil)), Bytes: total}, nil
}

// Verify validates the expected digest before consuming input and returns no
// successful result on mismatch, cancellation, I/O error or limit violation.
func Verify(ctx context.Context, input io.Reader, maxBytes int64, expected string) (Result, error) {
	if len(expected) != sha256.Size*2 {
		return Result{}, ErrDigest
	}
	want, err := hex.DecodeString(expected)
	if err != nil {
		return Result{}, ErrDigest
	}
	result, err := Digest(ctx, input, maxBytes)
	if err != nil {
		return Result{}, err
	}
	got, err := hex.DecodeString(result.SHA256)
	if err != nil || subtle.ConstantTimeCompare(got, want) != 1 {
		return Result{}, ErrMismatch
	}
	return result, nil
}
