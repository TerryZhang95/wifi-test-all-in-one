package version

import (
	"runtime/debug"
	"testing"
	"testing/fstest"
)

func TestBundledVersion(t *testing.T) {
	fs := fstest.MapFS{"build.json": {Data: []byte(`{"version":"0.1.2","revision":"0123456789abcdef0123456789abcdef01234567"}`)}}
	want := Info{"0.1.2", "0123456789abcdef0123456789abcdef01234567"}
	if got := read(fs, nil); got != want {
		t.Fatal(got)
	}
	goBuild := &debug.BuildInfo{Settings: []debug.BuildSetting{
		{Key: "vcs.revision", Value: want.Revision}, {Key: "vcs.modified", Value: "true"},
	}}
	if got := read(fs, goBuild); got.Version != want.Version+".dirty" {
		t.Fatal(got)
	}
	goBuild.Settings[0].Value = "fedcba9876543210"
	if got := read(fs, goBuild); got.Version != "dev" || got.Revision != "fedcba9876543210" {
		t.Fatal(got)
	}
	fs["build.json"].Data = []byte("{")
	if got := read(fs, nil); got.Version != "dev" {
		t.Fatal(got)
	}
}
