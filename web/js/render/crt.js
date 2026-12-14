// The CRT filter: a WebGL2 canvas that draws the picture of the PC with a CRT shader (by
// Timothy Lottes, adapted). A decode pass draws the picture into a "scene" texture (2x
// horizontal oversampling); the CRT pass draws that texture on the canvas. The size of the
// picture changes with the video mode of the PC; the textures are made again then.
(function (root) {
  "use strict";

  const SHADERS = ["vert.glsl", "decode.frag.glsl", "crt.frag.glsl"];
  const SCENE_SCALE_X = 2;
  // A black border around the picture, as a part of its size: the round corners and the
  // curve of the tube must not cut the text in the corners.
  const BORDER = 0.03;

  function loadShaders() {
    return Promise.all(SHADERS.map(async (name) => {
      const response = await fetch("js/render/shaders/" + name, { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load the shader " + name + " (" + response.status + ")");
      return response.text();
    }));
  }

  function link(gl, vertex, fragment) {
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error("Shader: " + gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Program: " + gl.getProgramInfoLog(program));
    return program;
  }

  function createTexture(gl, unit, width, height) {
    const texture = gl.createTexture();
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return texture;
  }

  // Null when the browser has no WebGL2. `sources` come from loadShaders().
  function create(canvas, sources) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) return null;
    const [vertex, decodeFragment, crtFragment] = sources;
    const decode = link(gl, vertex, decodeFragment);
    const crt = link(gl, vertex, crtFragment);
    const uniform = (name) => gl.getUniformLocation(crt, name);
    const outputSize = uniform("u_outputSize");

    // x, y, u, v. The decode quad turns v over: the first row of the picture is the top row.
    function quad(program, data) {
      const array = gl.createVertexArray();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      ["a_pos", "a_uv"].forEach((name, i) => {
        const at = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 16, i * 8);
      });
      return array;
    }
    const decodeQuad = quad(decode, [-1, -1, 0, 1, -1, 1, 0, 0, 1, -1, 1, 1, 1, 1, 1, 0]);
    const crtQuad = quad(crt, [-1, -1, 0, 0, -1, 1, 0, 1, 1, -1, 1, 0, 1, 1, 1, 1]);
    gl.disable(gl.DITHER);
    gl.clearColor(0, 0, 0, 0);

    let width = 0, height = 0, source = null, scene = null;
    let left = 0, top = 0; // the place of the picture inside its border
    const target = gl.createFramebuffer();

    function setSourceSize(pictureWidth, pictureHeight) {
      gl.deleteTexture(source);
      gl.deleteTexture(scene);
      width = pictureWidth;
      height = pictureHeight;
      left = Math.round(width * BORDER);
      top = Math.round(height * BORDER);
      const w = width + 2 * left, h = height + 2 * top;
      source = createTexture(gl, gl.TEXTURE0, w, h);
      scene = createTexture(gl, gl.TEXTURE1, w * SCENE_SCALE_X, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene, 0);
      gl.useProgram(crt);
      gl.uniform1i(uniform("u_sceneTex"), 1);
      gl.uniform2f(uniform("u_sourceSize"), w * SCENE_SCALE_X, h);
      gl.uniform2f(uniform("u_scanlineSize"), w, h);
      gl.useProgram(decode);
      gl.uniform1i(gl.getUniformLocation(decode, "u_rgbTex"), 0);
    }

    function draw(program, array, framebuffer, w, h) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.viewport(0, 0, w, h);
      gl.useProgram(program);
      gl.bindVertexArray(array);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    // Draws one picture: an ImageData. The canvas keeps its own size.
    function paint(image) {
      if (image.width !== width || image.height !== height) setSourceSize(image.width, image.height);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, left, top, width, height, gl.RGBA, gl.UNSIGNED_BYTE, image.data);
      draw(decode, decodeQuad, target, (width + 2 * left) * SCENE_SCALE_X, height + 2 * top);
      gl.useProgram(crt);
      gl.uniform2f(outputSize, canvas.width, canvas.height);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, scene);
      draw(crt, crtQuad, null, canvas.width, canvas.height);
    }

    // One pixel of the last paint(), from the top left. Only in the same task as paint().
    function readPixel(x, y) {
      const pixel = new Uint8Array(4);
      gl.readPixels(x, canvas.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Array.from(pixel);
    }

    return { paint, readPixel };
  }

  root.V86_PCCrt = { loadShaders, create };
})(window);
