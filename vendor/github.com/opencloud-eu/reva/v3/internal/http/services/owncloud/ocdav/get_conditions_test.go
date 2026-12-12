package ocdav

import (
	"net/http"
	"reflect"
	"testing"
)

func TestForwardDownloadConditions(t *testing.T) {
	src := http.Header{}
	src.Add("Range", "bytes=2-4")
	src.Add("If-Match", "\"v1\"")
	src.Add("If-Match", "\"v2\"")
	src.Add("If-Range", "\"v1\"")
	src.Add("If-Range", "\"v2\"")
	src.Set("Authorization", "not forwarded")
	src.Set("Cookie", "not forwarded")
	dst := http.Header{}
	forwardDownloadConditions(dst, src)
	for _, name := range []string{"Range", "If-Match", "If-Range"} {
		if !reflect.DeepEqual(dst.Values(name), src.Values(name)) {
			t.Fatalf("lost %s", name)
		}
	}
	if len(dst) != 3 {
		t.Fatal("unexpected forwarded header")
	}
}
