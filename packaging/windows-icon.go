//go:build ignore

// Create a multi-resolution Win32 icon directly from the shared brand asset.
// NSIS requires DIB entries, including the small sizes used in the Start menu.
package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"os"
)

func main() {
	src, err := os.Open("assets/brand/SampleGate.png")
	if err != nil {
		panic(err)
	}
	defer src.Close()
	img, err := png.Decode(src)
	if err != nil {
		panic(err)
	}
	if img.Bounds() != image.Rect(0, 0, 1024, 1024) {
		panic("expected 1024x1024 brand icon")
	}
	sizes := []int{16, 32, 64, 128, 256}
	var header, images bytes.Buffer
	write := func(buf *bytes.Buffer, value any) {
		if err := binary.Write(buf, binary.LittleEndian, value); err != nil {
			panic(err)
		}
	}
	write(&header, [3]uint16{0, 1, uint16(len(sizes))})
	for _, n := range sizes {
		offset := 6 + 16*len(sizes) + images.Len()
		write(&header, [4]byte{byte(n), byte(n), 0, 0})
		write(&header, [2]uint16{1, 32})
		write(&header, [2]uint32{uint32(40 + n*n*4 + ((n+31)/32)*4*n), uint32(offset)})
		write(&images, [3]uint32{40, uint32(n), uint32(n * 2)})
		write(&images, [2]uint16{1, 32})
		write(&images, [6]uint32{})
		scale := 1024 / n
		mask := make([]byte, ((n+31)/32)*4*n)
		for y := n - 1; y >= 0; y-- {
			for x := 0; x < n; x++ {
				var r, g, b, a uint32
				for dy := 0; dy < scale; dy++ {
					for dx := 0; dx < scale; dx++ {
						red, green, blue, alpha := img.At(x*scale+dx, y*scale+dy).RGBA()
						r += red
						g += green
						b += blue
						a += alpha
					}
				}
				div := uint32(scale * scale)
				c := color.NRGBAModel.Convert(color.RGBA64{uint16(r / div), uint16(g / div), uint16(b / div), uint16(a / div)}).(color.NRGBA)
				if c.A == 0 {
					mask[(n-1-y)*((n+31)/32)*4+x/8] |= 0x80 >> uint(x%8)
				}
				images.Write([]byte{c.B, c.G, c.R, c.A})
			}
		}
		images.Write(mask)
	}
	if err := os.WriteFile(os.Args[1], append(header.Bytes(), images.Bytes()...), 0644); err != nil {
		panic(err)
	}
}
