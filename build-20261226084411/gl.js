// What little of WebGL the map needs.

/** A triangle that covers everything. */
const EVERYWHERE = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export class Program {
  #gl;
  #program;
  #places = new Map();

  constructor(gl, fragment, vertex = EVERYWHERE) {
    this.#gl = gl;
    this.#program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, HEAD + fragment]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(this.#program, shader);
      gl.deleteShader(shader);
    }

    gl.linkProgram(this.#program);
    if (!gl.getProgramParameter(this.#program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const [first, second] = gl.getAttachedShaders(this.#program).map(shader => gl.getShaderInfoLog(shader));
      throw new Error(`A shader does not compile: ${first} ${second} ${gl.getProgramInfoLog(this.#program)}`);
    }
  }

  /**
   * Makes it the current one. A number is a float, a list a vector, a texture a texture.
   * What is a whole number in the shader goes in `whole`.
   */
  use(values, whole = {}) {
    const gl = this.#gl;
    gl.useProgram(this.#program);
    let unit = 0;
    for (const [name, value] of Object.entries(values)) {
      const place = this.#place(name);
      if (value instanceof WebGLTexture) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value);
        gl.uniform1i(place, unit++);
      } else if (typeof value === 'number') {
        gl.uniform1f(place, value);
      } else {
        gl[`uniform${value.length}fv`](place, value);
      }
    }

    for (const [name, value] of Object.entries(whole)) {
      gl[`uniform${value.length ?? 1}iv`](this.#place(name), [value].flat());
    }
  }

  delete() {
    this.#gl.deleteProgram(this.#program);
  }

  #place(name) {
    if (!this.#places.has(name)) {
      this.#places.set(name, this.#gl.getUniformLocation(this.#program, name));
    }

    return this.#places.get(name);
  }
}

/** An empty one to paint on. */
export function createTexture(gl, width, height, { format = gl.RGBA8, levels = 1, filter = gl.LINEAR, wrap = gl.CLAMP_TO_EDGE } = {}) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return texture;
}

/** With smaller sizes, down to `levels`, so that it stays calm when zoomed out. */
export function createPicture(gl, image, levels) {
  const texture = createTexture(gl, image.width, image.height, { levels });
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  finishLevels(gl, texture);
  return texture;
}

export function finishLevels(gl, texture) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
}

/** Draws with the current program into textures instead of onto the screen, all of them or only an area. */
export function paintInto(gl, textures, width, height, area = [0, 0, width, height]) {
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  textures.forEach((texture, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0));
  gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  gl.viewport(0, 0, width, height);
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(...area);
  gl.disable(gl.BLEND);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(frame);
}
