(() => {
  "use strict";

  const FALLBACK_AVATAR_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAMAAAD04JH5AAADAFBMVEUYOzUKMDcHKCYCFxYCCQoAAAABCwECEwMCGwoTKgsbNBInRhgsSiMtUSkzUysrSyokQyIWJwgbRTcDGgQjOxoIJAkIJxUbMgsiOxMqQxsTKxMoSTULNyQBFAoLGwMYOCYKEwIqUEsJNxYrWEUSEwATGwIKDAAYRCg1VDkbGwEZFQIVUS00SzUmOyYZNRgbIwMrVjoiIwMnKQYtUzM0WjMqZlIkKRUoNwsiMwsmRio5Zzg8dFU5Z0k0WzoySyM1PBQ2NwowQg4lGAE7Yzo8a0NHeVpMgltEelM0W0RDc0tGakZDaztEXDY5VCo2SBY3Uxg7Y0NCa0NDc0Q4aVRKhVhEekk2ViYZOA0iMxNThFtTg1NSfEtTdUVUajVHZSlGWidWWSZHSRU9c0dTi1tMeksrRBNajGNmilZWgkpSekNWZipQTRNLfFNSeldJhkdHdioUIgRmlmVjmmtqnGtmhkhldElUkmNbk2Rak1s7XDpkm3NppXdzqHdym2VolFlqkkxkcTQ1KARYh1VjmmRUdTlGVBkLGgoaKwtJZjZzpGpxml1ai1xpgTtMZxwzVDM6XDIpORdKMwt2sXsqRCMzSxp3t4gXKRZDdFI8YzNDYzOBvI1HdThMekRMc0NKcjwnVxcYRhUJNQw7Wix3upKBxJM2ZBxuoVxDazQ4ZSg0Sic5dzYtbSpKgjAUTxcKAgATAgAXBwGAw41zq4VIhzg7gzobZit7xJRpomsdZFY4h0tHkU5KiGZmTyxQDg9FAQYoAQI5BAhmLhNhGgUzAAE7AAFMg2JThGJbk2tljG5lmXZZd2RMak1XiWlqrINGfGJztYtlp4ZLdEpXaFgwMitRVEpzwpRTi2NjontPSTNTj21cmnNrs4l2x5dzvJNHJSdPMjJGiXZYl3dMknlcmmtknINRFChXmoRtsXtIBhRcpIdkeWJabGA5FyQ1FBBss4xirJQwcmtXNUQWTVA7g3VdoHRquJQHERMDGiRKlIYXPERYlmdxwZQ8i4JYqJJ7y5mBzJep9wtHAAAky0lEQVR42rWbCVjU9dr3x22QgQaQHWQpAcHYQVkERPYB2REYEFCWEXVABAMRRWU3ClCQJQER80X0pB4r7cQpPRmMJC6kYmCaSGmep8xTWR479bzf+/cfEBXM972e576uLpVlvp///bvX30w83pSp06bP+F80Pl9hpqJASfmll4QqKqoCNf6T3+bNIoD/bQJ1RYGGkrKyiqqGQPMZAN5UrWnT+f9/r/3CCOqa2gIdXV0Ngd4zAPq82VrTDKbz/8cQJnwhvoKhorZAINCbAGCWERHw/4cI+PzpE74Un29sqKaop6U182mAl3nkgpkGCn9KwOf/OSWfbzBzpsGEP0ahoKmpqa7w5Dc5AID9uQ/4CgZ/iomI13r2KccewEBd/elXIACjqfgd9RcAUGe//7yf4xtoTcXzGEz8I3DCM0/Ae1kfLpiqpWnwAu5lBBMijH4JALNnz57EBeN+7gkAfXLBzD8HIAJDQ0NjhvD0dwwMWCpzAK9ovnhE8+YQwGwtTYUX+B2EsompqYmxsdnTAAYz6eRhClqz586draXw4gDm+vpGRnr023+iTd83MwOAhcU8E7OnvjsTuq9oEQH+8uqr/w8u4FlaWhlZ62k+H4CLHj4fAPMsbGyI4IkfV9CC6quziQB/m2P76isGL0rAs9QngJnPzS8+f6amluZMY2OTefMs7Ozt7e0snvSBwiuvOjhCdqaBgdas+fPn2859YRcwAL1Jc4B5HiGmqWc9d671Ajs7yDs5OTk/ScA3eMXF1dUVBFp6c+csXLjQ7dUXjgIEIUJgEgfwR01dz8jFwd1d6LHI09Nz0eLFi5zsvUzGfgWAs/W9fXxcbedaz7Vd6Ovn7zpX8YU9EGDrYqQ3WfE0YAUSwS9wsfURiQKDlgSHhISEhoaEeNpbEIEccOZs/bDwCB9XRwfbSD+/qKXRMcbPPsgkAG5wwcSViyYJTU04Z4aZSayKj3+UOC5+WUJiYlJS0vIVKzgCzgy0jGzdRP6icB+fZL8UcWpimin/Gf1JCHhuAQ4AmPj8EXp6moYU+87REVEpEsnKlemrViUkrF6+fM04AkTeXNtIf2mGr29UVFRK5toQiydfSAFdZLI2wgskgAknInKAnp5iljEA7KMj4iTrsnNy1q1cv/41QgCB3TxjVntQheABf78USW7ehpS4taF2T72OurqmuvokBLzAfBUjzUmGCHVFPT09NVMTk3n2oUFxko0FmwpyNhduWb9+61YC2GZnYcw5QM9I3y21aENxdnZxUUmp/ZNlCuOQoqKipvokAOGOLtZlk+SgoaKetaAcdcfLPqQiXpKzCbZ98+tbtowjUCAHWBvph0kri7MLcgrfeNPJZOzkuefAMBSjraipMGEY8LyrVPWMJwUQWFvH2tt5eW3zTFpVyACI4HUQLF++IsTT087UmNqAtZFLgLRyXU5BzsrVi+3M5CEsb94KWdoxMTHlWZN4oFrFOmuSDOEbqwmsVVVrnOy3ee4oLVmZs2nnTgBsJydwBIs97U3LyrRwBHPdpRvW5eQUppc62bC+RoMoTEFBwZABaGcZTwwgnNQBM/hmWbGqtcoedYs9PVcklWzZvnPXrl075QSvIRBLQ0Kc6usVtfT0rI0cGlKKi4u3JKywz1KXu15TU1tb09DQNKs8RidG28ZwYgBljbJJi5aZTazqS42uTUmlpaUJ6wsB8NZbbxHB5s2FyIXVSUl1ITX19YhUPSMHUS4A0leHOGnLWzufPbpaVlYWRnKdmHLTCR+Up6Gn8BwADeXG3c3NLa0VJemFm5n+WzgGACAdtzKCmlg9BqCfLM4rzlv1ZmhaDAi4KGC+t8my0dZJU0rTKTedMAjryybvg8Y2NR6NEanpRUVFKws3b+IA3pIDrHyNCErrNOACrfp6F5+ovLwNqxJD9+xp26vORYGxWkybc7mNjXNaXXS0h0a54UQAz9Hnm9rVeLS3xqev3FL4+nYcwL633n5bDlC4Ei4oWZ2YFFITWw8Ea5ewKEluyqrE/XuIQIE1UYWsmDYdBhDd1Bok1FCcoEXyFCafHw2z7Jxr6pIqlr22Zcv/2U4OeJsAQLB582YArC8pSUgMrquxRhRYu7gvTalMyexIPLB//542lvTYA2J0dOxtbOxCElubm72Vy40nAHiePn7V3mlRSOnqretBAA+8zQh2US0oBEA6AJI6azWsra2NjKpEUSkpmbvXdhw8eAgEGJ/VNfcyAAu7RQTQWlduNgHAZPJI36wsGwsLCy8ve881q9/Ysn0TB8AIcAaFQEhfldCU1GllRQDCIHSizL/shh089E7b3r2amnv3xsQg9uZZLEpqLSlJDDHlvygAvAf5LFP0ocOHDx856rVtzer1r3MEf/3rW7uOkQtAsDJ9WcWS4E5dAuhsas6My4T8u+9mvnfo/XfeaWvb29bWFmODMS7tQEdrQqnzBA6YEIAeX6283MbUbLR6Hzax27H8jddxCsf/CoJ9u1gckg9eK6lgh2BkVNve0YwTWLv23cxMImAIAMgyMbFROtCUmLjYYsaLAVD0kv48M/7jjcfYwnPNVlYLj78NF+yUH8LK9SUJSZ0eFAVWnUs6OhLffHOU4ND7e955R6lN29TEVFvpwIEDIXaHXwyA6avZ2JgcHrcQ0xftV6xeTwTIA84FrzMXJKAa4QzqrWs8okNhpWv/8i7svYOHkJFKMWqmplk6KAOh9hMdwAQAFH1q5WpZJuzvY12cTsUJBCcYwb5dO6kpEsDWhOUohwJkYr1OWlqak9PiUPjg3Xf/spYBaCOUBEpKdWnOJjNeCIA7/vIsCljoI5QVHreWxaWr04lg3z7qSa+/TrlYQj2pRqCmBmxnZ2c7GzunkP1r1/5l7VrUA5TlcrR0XaVJ9Z8GQPjjdbTLs6hxQB/JNNZc98a0hZQmFBEBmuJ2DuC1BLTlRU4gNoSvbbKwOZrZOIXuf/PN/ftD09KctWMwUmCqmVif/zQA6ZQ7OzmVm1IAalIayes6HLC3TSkNRakoZ+cuakjbmQO2rl6+YoenvQ2trMaGpoas4xmXO1E04ERitEk/Rs14QnkKsKcAFDQVBTppTs6mtI2Qftve0aqKf+1JCwkpTUynyWg7iwGaS9bs8NzmxS2LZqMzh5mpUxqZTkyMQEBz7UQXCpzxnnKAYoySEjxHJUCzTQl9BQTqCgY4jHfeQZvBSoI4KMzZzpJgy/o3tq7ZsWObl5eJmZncpfJXyopBSLbpUAxkGU54oaFA9jSAgib06+oYgLF2GxT3vNP2yt5XXpn7KulTWC1eHJJYguZM+pwDoD9v3tM5xs0CCKYsQ4WJ9EmdXbfwnviyIUaHuhAAzDMzM9RW2sMI3nn1/fkfvA87dOjQHhyP/eLSkvUrV26h8Xw10yeAw88QsGQynvjSjlYFTYJTeAIA/RunjEHPfp6xsWkM09/z/vvJf4MdPES2P63c1MTCE/3xjTfe2Ap9DgAIz7iAXefwJ9s4II/MBcE4AERAlrPTYrb7WpgAgHng/UMH//ZhFwjeO0h9VgeHc3geEWwdp4+13eLpRJt8HaRcgzwchOTljf8F4yzkIBZwJ2cbE9MsAOzfj6d+L/PDDz/8G0M4sEebPSn5YDXWM0Qg07d3qnGym6zUTOAArteT/mMAiktjUxu6gPBcVONsY4pBas/+A4cOHXzvbx9yBABI43aIw16LSiEv18fassiDIvcF9UkJZcsU8o8B+ByAqYWdvfOiRR66sTY2VE0OHDh08ODfyAUffpj53sH9coAZZvYhK8bOf9u2HaVJS5LqnF7IB6MFwMzMTAHFizfuqwzAxt5JN7i6XdmZZslQuODge2ivcoDQttEtysIzZMUKTy8OYMeK5asTEppCJml4z2ExM3vGAzaxtcFBrbsbicAJBASAGYcIkl2jlUbHOhN7xMo2r6NHjxIA9FdhOAqxM5tA5LmXNfzxQUgnYyPQUGlsSV3V2qjrjNhaDB9Qc32Xhoxk1/Y6Z3lVN8PBb7MjAMxrcAAqQ1F8RYjFs/J/csf+RBqCQE2gKvRujk9f1RFcY2/vTD44sPYvsHd3R7h6V0ePBsFhC/tt9nbzjh4BgOeK5QnpK1euLFqW5Gn2jLzCCwOwXca0XEO5fXdzScnupmDdWCedNN260AOJsAONrt6N1dF1NnKAecgXr6NHDh8GwBoOYGV8xQqvZ/QVnu+Dp+cBvmG5Tl1S4lqMd+0YNnV1dZXrQplFtzdWt0ePHTMDMDlMADvWLF+9jABeS1ix7fCT+mP2ggC0k5vaLw4tTUxMiu70qK1VVUVzQnVOq6sjkBAniycBZhAACBJegz4BHB13ogoTIDwNM9FYboZi4BkSUleH5weAUhrdjeK/RYs8cexm8p+xt7eTA2zbsebvf9/6Gmz5jjEA1vBGJ1ru79yF1syZ7L6K/xwAen0Tdins7Byro6PjbG9nY2FjQSlvgTbJftWEXRnPg8OPen20gyPY+ve/7/j4pPwM+OqGjwEUDNQNYGhBejSgCRQ1xy6HJwFgEGbzTLOoqdrQBT1GDpixMZs8+MY28Ii9HZ3HkZOnPtrxj78z+8cnowAYrdTYKMAuEmdqaqobGpJ8G060TkmJLq3UGcJzAOSJSYMe6XLvF+Cv+GpZfU1NDTVNABw+efqjTz75ByH8AwCnj9BvGgusNASKWeyWSmGmppYW3Rep6QmYPgzTYowiG1WeCzA6OREAfxTAsEyxXqPWw8OjbhHXAY+c/JQRwD6RA5hZq7g70o0E/bYBXbjqKWqqqdUL0lgoh1JU002K+thENFmiMAIDhgBcM+OyrPp6DSuPzuDg9uBoj8VOFnD4kaOnP+YIPvnkI+4I6qvcGsLzPWKzGIG6ph4HUK6jNAYABB3EgjpPrm5g8DwCdWqchqZl9dZGLirC6iZmSe11i9F+sD2fPP0xIZA+c0CZSkN3j58ov07bUJ0jUJQD6LKcpht3ZFmakkBPkzdDfttL75tNRjCT5gc1NT1ro1oH8yUVQa2wioqKxCSPRXbY348cOXry9Kcfk31KDjCzcuuRyXLjWoLTFJkLDMvoslZRUVBD588BhIZSNFrr8Wjmh7ye9SsTv9vH3GNI2SCwVlWpyg8PDGxZBWtpKUmoSAzWtUc/IDt68uTp06dPkgPqw3rO9PZmV2YGBavqlakrqJdpsps0gYbueAAQKOkIeIQHeaO5c41emex9A1pYy7U1XBwcvSugvwz6y2AlJSUVSzprFlhQS6CLjCNHKADKzD8701tQsDEvJTWoysWoXk+LbjKt29pUa5WVKXifBDAkPBwtbK7R7MkQ0KRiVYWN3k0VFS3LlnH6y+LT04uKlgXmW1rVs6n8MCsBZlZn+3o3bSooyJbEpYab6xsZWZPNdXFRURHCgjsBER0cHE3ZqKPNy8pi+ioOjo6OtnNmzX0KQX4/gR5VI2wMQuhVVCTgyZclBJ5dlr5y3bp1xXmSjLMBQBj9jfpA6B87tqngRLZEnBFmTu/K4fkhX1VVXZ1f3d4eTCbsRDHQcXbm1dfjbF1Uqty9XX2S3dxsXx3nhbHkBIBAuTGipaJiSVISpq+EiorAs/GVxdknCnaeO9fb2+cbYFXGlcAyy/NnSJ8A1knEDQGWLlYAIIn8MJ+goI6mJUva26Ojoa/jhH2eF6uhW+shrHIPCxc1NDREuoVxCHz+dAODsU8V8PmKqt4RqfEtBJCUiAwAQEZedgFW9QsXLlw8t1EiNeecUB9wvpdu9REEBJAhygeBlVWtSlVYskjU3NzaUQGCYI+6mlhnMp6GrkenEHDhIqk0w7dBlOxmazvXyJrygt5QlV9PlBk5JEvj4uNbm5LIloDgbIZsY8GxXfuYXTiXLc4nAjOryL7eAqZPABKxNNzcUt/FRd8hTOQvTY2PX9Va0ZQU7VETiyZTrg0A6AdXk/5SaXxGRka/yCcswNbBRRVmZc2V6xl8g3p9N38xvWsmJxgFoNuSt94+fvz4vmMbxe71ZmZlVg09vb2bCnqhn71OJunxFeH1bC1twxr8pX7x8XiFjsRg0qd7wCxtZx6V1eqgcFF/KvD6+1sCw8PzzR1UMImoasSqmbKGZlDvEtbg1yMRF8UvozigUKwI/ByPCn26uwTAvmPZUpf6svpLZz+T9fbmMIAzMlnP+QY3t4CAgLAGX18/eoT4VqSuFV4Z1d3YNEub1ykMXtJUEQj9/v5ly1DhmpqqhSrKtTU4IzRiEBiUQV/k2yORSCqL0uNbgNCESGIAF/YdP86uTwGQE5e/oH7Bpcufowxs7N14Jlsmk/X1dPuCIMxtoa9fd0+PWByf2tLR3qlRX0ZrM6bwcl5wO/RbWpqbm+P7W1rpfcnS0LrFLELsy21Qf5GkluAnfUklCFZxBOwIzl24cpwj2LfrWE5R4KUFCy5ZXv68p6/vDJ5eJhsY6AJApFtkg29XT1ffgDglStofFFwrB6D6xmtvbOpobS1hxY30S1eEYPCywWZG45AuCoSDuw89f15eYSUB4BRaAlGPMnpkVzmA44iCfbs25RSdNb8E+2LJ55991tc3KJNIerq7z/siuXy7u7r6+sCTIo5KBYC1YpkxezdJUcBrh34J2apVTB/yXhampjZqApReb7eF+HWR1C9FklfI6adTpPSnxmcU5Q4VXNt35csr1ykNdh3rPZNx9jL0b9z46ouzQIDDo6S+OHrf891dN28ODsMjubkpABCqIr/KyjQ1FbUFurymjoQSuZH+Ik87C7qdULN2Mfdh5AMpUWJ6/MLCoiI8PywjDiaWkAOuX7lyhdMngM8vf/HVjRtEcPksDPEcKGrwPd9189atW8PDwziV3AE/abijsoY12rNiuUCgq/wYICEBx8/eCTQ2LtMzsvXxjxrIlclGRvI2bMgrLiZ9uB+pimhISUmprDxz4tyFfVfgAJSiC8e+7j3z2eeXLwPgm29u3PjiiyWWnZc6O83dcPo3b92G9fb2EoGfb4S3sBYE6I7Qf4mXWJHAWWJS0goMWfNIv37unOSolLzsjRs3FhScOLGueB304f1ln2dkSGSyPDqMyjMFdxgAyZM+AIjgm2+//RZOuHRpgZfFAivzyPNdw7dv37379dcgyB6RDfg2+DiqqGI0FtDH25R5iVTaE1avxuOvWGQv1zeyTY7aUJyd04u2SgQ5xYUr09NXLTubkdEnI4CiIrGEAC7su87JQ/+f/zUG8O133y1YMO/wYeN6/cjzg7e/vggbBfDzD88XKisxgBqlOh7tfatXr36zdAXTx/RrXGak75NaVLgum/Tv3LlTQABF6WjAZzNw9IhuiViMv2wsOMe8f4zJ//Oz/yICAvj41Knvvz9qxkp45M1hpi8HyAMAzgCDAEeQxqPPI5SWrllD2cfuuvjADuiPW1m4Loe6CgEUEACyrx+1WsJMLO6RyIaunjt3j/P+mc8+gz4ICACT2aen2Gw0Yzov8ubtixd/+EEOIMsbQBq0e+gKtLW16wXaOjo8kl8Bo7fC6YMpfH6ZlXlgfFEhAAo4gDsF2cVUhFv6U6VScU+PhEpaTx8AQFDAnM/EyeQAp08ePcwB3L91FwByD5zJq4zKbG2KrtPRLseMWK4dq8Nj8js8t22TX/Xxja313Ui/cPP2TZt2Hjt27hwACotQgkHQT07IgD4ABmVDvfSi/8TJf/65XP9fowBsOpthMOv+8N2L9+4BgGVBZVxqc0e7R412uRrGXCRiLG8FvQvP5LmBYnq9fliGZN26zZsBsPMYHTIAJEVxVH9QAwMptf19peSC4eEhkv/iiy8uEwPF4L+++YgBHGUnMGPajz8B4No90t+YzelXB+vGlrNmqFgeG8ujqx67MXnou0A/OzsH+ts3HeOCrCA7j8IuQ9ofWJGPzubmhu6ZAR8M9slrz1dfXWb2xVekDwDOATO0Xu4avnju2rmLV3uHZLkpeIrWJjRjZwagVi7Q0eBts/fymneUmycpAFUCM85szIFtwgkco1njwiYMF1TEJH79gfnmnAUEnvU9fx6l56sblHYfMYQvoP+R/AS455n68k0AnDt3dWhINkD6EU2IwJpYgTbNI5jGlHl27KaZ6fMVFK0sA8Vncljqk/6ufcev78N8WXD155+HZLLB7oYAmm+MjKz0LQMiGxrOkj7bSL79Bghf3fgIOfjpp9gP5A80dT4ALhLA8IBYiiMMahd6oNNTDirpKil7CAnAxIy9QWasae2SLxLTZ2VOwAMFDAAeIIBz5xBGV4cHuyMDLPWNtKZN0zJysZ0TEHDpu1OfMjv18bfMyP+PHcCfMp+yEADDgz3Qp1nDAwA6OhpKqsrKLwmDq3nofSAwMzZVtHapCk8tyluXw9kJ5AC9O7SLEuHavQcPHty7ePtWV+QcF/ok9HQgWFld+p7WIWafnjr1MbedkQPkIYAsJACwD+WK+8O9q6uF0R44ghpdVeWXXiL9fB4NPmq0ub/k6C2SpuQVcwDrGMAxzHw09l5H17t+nRHcjNSfTR/F5k+fXvbLL6MrGccwamNV4Ncf799iAD8PDWSIvKuEtJR4eCjXKquojAJ0qri41Lo4ODS6Yi4WV+YV06eVYDkIgp0oAxdwCqQPu/7gwcXbD2/OnzX1l3GffDr8mGE8wfRffvn11ykEgEJ09ecRjMf5lp21tbXKHp0qKhhzCICOICDA3d09ICw8XJQqFaeg8a7jjKUh5eG+68ePX/mS7ArzwcOf5v849YmPXmE/PylngDgLyVPfXZoC+/cHP1EhPHd1JCVOFFalTwuCMraAqirsYQQgFPLCw8KgjvKSmhpXVFmZh9b/GODOLpInYwAcwa37H0xEMCpPofjNDcuXX/73v//9433MAhfPFZzAohpOWxptKMKq6nxvb3d3RyEHQOqBIkxZ6XFFRZUSIiguplPYvv3OHYw8x1+Q4DR7eCb/zb8uXw4gAgA8vH3x6omRvBRpYJg7diRaEaubgsJ9fLwbHbEhCnk+0A8PPMvmvPh4TFoSjB/F5IYc9PvrBMAGf6ZPYXDv7t2H9+fPevJ/Sjh88vQpLg+/gf0LAJfn8Hg8ANy+fbFADhBgrm+p4gD9jtaIiAgfV293x6oqXqN3WHggOSE8EM0mPoMREEB2wZ1r9+QAchcwgAcPfrh76/583pMER77/7sY3cmP6llbWRjx2BFevjjzCMCoNdAtDvDmSPrYARuDtXc2Lbq9GeQ8Iz4ctCWxJJYK8vGx0gzGA42/LjwGpCAPC3Vs/PUVw9LtLqIQcwFdkCywwWc26/9PD28NDI3m5KSl+/SJRMjwfFET6qalwQriPqytPubPT0tzc0hJ/WJrnU5PBrCGRZWej/I0CjBrTv/4bCC7e+unJOPgFC8ll1GICuHHj+++9aLSYxpv/00O5fopYKgUCZCNoC0pNXSqifx3k1bqodHbWWlnVIECJoKVfij4nk2VvZB7Yh6mfe/oraAuoCNe5SLj78D/3f5z6yxjA9AWWAQTw3fenTp48Mq4Q3gJAbkolAMRxUsguTW1mhj+WLk1OPshTdXFRrampWbAgVsMKGZIfBAQ/8QBOgVxw7QJ9WABG0jSAX5cXRY5gyuNjKLOytLyE0nz0yOMLeyqEAJBJKsUEAAIgpMoJKAySDwKg1kqjJnYBA3BRQWnyDgpf6heVC4ITNJEyw2ByDdIX5FWZOeGH3/9z/4N//zpGYGKxwGvekfHv4P4yBXVoeBgOiIuKEpNhoYmPX8XJs8/7AKBWVUMjVlBfXx9bQ0kqDHZ098ZOgq0gr/gEs2JMhyfu3Ll27do9GAOgjADBQxSEKdNmTGK/TPmRnQDmwFSUWSm2KXEKtotVra3Nra2t0O9wRRDSNUBseX15+YJYK7rIUnEAQfJSaUrlhsJCWkhWrk8v2pBH3sBgce8ebWNcYX7AIYxzwnibPo3TH5ZJopaKkiNEqZlxOAisV80lu3fTVefujg7Xjg7OA5hPnGM1EA7oS9iH3b3RGVAX8dOrSkpaWyMyUx6NYEvaePXcKMAfXG/4ncXi0wTTp/8ybeqPH9ynAxiWiaURPj4+EUtTCSAlhX3YqaOjIyioo6OxsZFXywjIalyUlem6sFbFodE7PLAfhbGkpCOxqbHRNULaNYiNCJsKRoPrDOCPLx+fw5Rfx9ojTQrTfp06ZQqnj0lMJu5H+vski+hckQ5Fcc0EEARjACoeyrq6GhoaNWgTKsrKdDfkouJY3djEdsak4Giho6OrT7Jf1wCtqr3Ycu79xhH8QRDyYPxxypSpv5JNpR74I9Tv/0T+B4Akoz/ZjVwgklIowgeZza1MPwj61bwqIU0IeHSUaeFLynCHhiolw5IlTViagjuFwioKy4VRKQMDBPD11xcfMIJRhAc4h4c/3QcE2QeQht18+JASECbry2BH4IMwwFpDAHHxza1BQa6oxI3VjryqqvZ2NGcMBe7mjkK4Q0NDt7azMziY3YZ1qlDzNncPS46iZX1kCAQXLz5gcfAHZ/JofPif//xEyjdv3nr48Pbvv/9+9+5V0pf1ZKDq+vhwpwAn4Azim1sAQPrVQh7c4I3UDw93C/POb4/20NWo0dWFU0JLS0vhAWGVA8w9bGFUV+7I0M9XyQOIRCoHEP9vGHPDb2D4/Tazu7//8MMPD3744R5NggQgXcoA0HnCfERLM1EL0lNbIoLY8wcLeUFBKM7og/Th/SYGoKGrSxfaodBPaq8iAEfvyJ+6BrEKXmV7LkrkvXsPHhOMMZAy2W+//fYAkwOGcZmsz48cAH/nV1XhKJObM9PT01ObI8KDvPMxIivzmlMz8aX49NTUlt2JScEeurpKSrq6AKiLTkpMbKpGA8Xzd90a3kirKJtwyS5ee/DgypdyBLkf0KV+u3Llt9+48e06AKAv9hVR1yN9B7qQDtrdnJnZTGfQiBVBWZmXGkcJH0cFqoMA6Iaytq6uziO4vSmxowN+C3Mb0wcATnZkZGjoZ0TCg+sUCP89DuHL0eA8zgA2yvq6ff1FET5h3u7mzJVIaVQhFOKWjqbqdqGykjKP6VPJYR8QjRaqkCEGhBgcOnYH+fi4RS7sHhwm/zMHDA8PDg4MDg7T1g+EcV74Y7yx4W1osItu6cYBODa6uu5uXdXS0tqB845WVlLiicVFVJ8qi9JL8LVqR0xJDirIvfwO6hZB4ZELfbu7Ho3IA+Dr24ODXd3nu+GS4dt3afFGQhw//sfThtS4d3GjDD8KAn+RTxhyjAEcOODawepwEzsBBlAJQ3KmL2sNavL2cQ0Lw9iEuZFuD1tbsIt35z4ip4Ogt3d4sMvXd+HC811070aFli5JMLl/yR3AqP5xpCZygC5qfX39/ND42RjsPg4A+hyAH7uBBUBqan9geISI5ibkZVBLMwCQHVK/gdxHeUQwPNwrk0gbImEL2dVfVxcK9NBQ71VKiivyHsXVxwt4/iG6Ke7284uK8otaihelUuPeeKCREezuaMRYzgAGBgbYpVMURia6g/FfGpEcEUHZsmoZDam5jx7l5aERoK5K4vrDwwIC5kfCBTgJdgU7MNAn66X4oE59nfoE4u/CxYu92Oh7ekh/YKArJYqOIT+/uhplBy0QzSDIFQQMgIo8APz8/Oj2BX9Il2JuosvQuPT4uMrckREAEIGsMr5liXnAnPkA6O6GvhvicyF83COTDW3svUoDFBsZLiABe3tlBNDjhwqem5vbBQIUuurqdhA0ggDdqBFloI4AugYkdOnj5yfOELM//f39o/xoeCjCIDAyMpLHAPIq41uXWJrPmQN9nKufv5u7Lf0jsqGBTgkQFCd0G3FOri+TSfoGSP/Ro0cgCA+jd6wIAPnVIXdBHc8PXgRpjxhDWw/dyYv9pFK8/kDlBrKRUYC8yvSWJZaWtqRPAFJRgL6+/pw5AQFubg045S7k5uAwGd1cMfkhVIxHePzcvEe0GIgAsGRJ4ziC6mChMs+3u7ubAYC1pw/EYj96vgFJLumTAx7loQ9jrmsJNDfn9BfCR0t9zPV5s0BACJFL8RU8ChgGu2imluUSzc8gGJERQm4KAtGHPHDgADsDCgNywUs8eivFT0w3fyDoyx0YSPEDkngAUykDKH6UhzUBAPHh2F8C6NhhSxFT+jwA2DIC+Xd8z5P5stgkf5A+AAaiyPxFYaMA5AAayBodHYW85AZ/ejMHR99N54WIBUAPbUe0peIFNlRKcIySuMBAUlnY4N+AAQcrdYC+C+cBW1sHfWZgIJtPcUEX/YOPyKCfmZm5FHMhCkx09IEDiU1NFXQE8AQDYAQwX4oGpMxAF+VFbt5INtlI3oYUyUBfnxirHaK+Aa6O8EFZCwiYoz9r1qw5BODg4OJiZEQ3V7YBYfPnz4dP3CL9/eh/+4JFRWUuxfwdEREW4AgA1uIIAKUwGtWY50MAvhT59M7GACEM9uWy7fDExqt0uSfuocjoDyR9X19/fx9vc+Z5FoNubgFwAOlPnVpv5KJvS9/hQhOR0sB2MUz/BzGAow4GR0eHgqBDrk/GQ69jP5m8sAEE3VTdcimECeDqz0OyyrgoEPRIRXBAA37AV+QTYKvPud52fqQbEejPJX0trdlGPJ4+R8BC0y0MuZ+PwYOFvmOVUDgeILoutC46+v8C61QbTSYd0vQAAAAASUVORK5CYII=";
  const DEFAULT_DISPLAY_NAME = "Darcy Reed";

  const CHEVRON_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>' +
    "</svg>";

  const PROFILE_CHEVRON_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<polyline points="6 9 12 15 18 9"></polyline>' +
    "</svg>";

  const CHECK_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z"/>' +
    "</svg>";

  const AVATAR_PALETTE = [
    "#1a73e8",
    "#0b8043",
    "#e37400",
    "#8e24aa",
    "#00897b",
    "#d81b60",
  ];

  function installReactDomSafetyGuard() {
    if (typeof window === "undefined" || typeof Node !== "function" || !Node.prototype) return;
    if (window.__agyReactDomGuardInstalled) return;
    window.__agyReactDomGuardInstalled = true;
    const origRemoveChild = Node.prototype.removeChild;
    if (typeof origRemoveChild === "function") {
      Node.prototype.removeChild = function removeChildGuarded(child) {
        if (child && child.parentNode !== this) {
          return child;
        }
        return origRemoveChild.call(this, child);
      };
    }
    const origInsertBefore = Node.prototype.insertBefore;
    if (typeof origInsertBefore === "function") {
      Node.prototype.insertBefore = function insertBeforeGuarded(newNode, referenceNode) {
        if (referenceNode && referenceNode.parentNode !== this) {
          try {
            return origInsertBefore.call(this, newNode, null);
          } catch {
            return newNode;
          }
        }
        return origInsertBefore.call(this, newNode, referenceNode);
      };
    }
  }
  installReactDomSafetyGuard();

  if (typeof window.__agyPatchCleanup === "function") {
    try {
      window.__agyPatchCleanup();
    } catch {}
  }

  function ensureAgyDomBus() {
    if (window.__agyDomBus && typeof window.__agyDomBus.subscribeChildList === "function") {
      return window.__agyDomBus;
    }
    const IGNORE_SELECTOR = "#agy-browser-tabstrip, #agy-account-menu, #agy-fx-bg-host";
    const ROUTE_CHANGE_EVENT = "agy:route-change";
    const FRAME_BUDGET_MS = 12;
    const queue = [];
    let scheduled = false;
    const childListSubs = new Set();
    const characterDataSubs = new Set();
    const pendingCharNodes = new Set();
    let charFlushQueued = false;
    let sharedObserver = null;
    const nowFn =
      typeof performance !== "undefined" && typeof performance.now === "function"
        ? () => performance.now()
        : () => Date.now();
    const isIgnoredNode = (node, extraSelector) => {
      if (!node || typeof node !== "object") return true;
      const el = node.nodeType === 1 ? node : node.parentElement || node.parentNode || null;
      if (!el || typeof el.closest !== "function") return false;
      try {
        if (el.closest(IGNORE_SELECTOR)) return true;
        if (extraSelector && el.closest(extraSelector)) return true;
      } catch {}
      return false;
    };
    const flush = () => {
      scheduled = false;
      const start = nowFn();
      let ran = 0;
      while (queue.length > 0) {
        if (ran > 0 && nowFn() - start >= FRAME_BUDGET_MS) break;
        const fn = queue.shift();
        ran += 1;
        try { fn(); } catch {}
      }
      if (queue.length > 0) schedule();
    };
    const schedule = () => {
      if (scheduled || queue.length === 0) return;
      scheduled = true;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(flush);
      } else {
        setTimeout(flush, 16);
      }
    };
    const enqueue = (fn) => {
      if (typeof fn !== "function") return;
      queue.push(fn);
      schedule();
    };
    const ensureSharedObserver = () => {
      if (sharedObserver || typeof MutationObserver !== "function" || !document.documentElement) return;
      sharedObserver = new MutationObserver((mutations) => {
        if (document.hidden) return;
        const added = [];
        let sawChar = false;
        for (let i = 0; i < mutations.length; i += 1) {
          const m = mutations[i];
          if (m.type === "characterData") {
            if (characterDataSubs.size > 0 && m.target && m.target.nodeType === 3 && !isIgnoredNode(m.target)) {
              pendingCharNodes.add(m.target);
              sawChar = true;
            }
          } else if (m.type === "childList" && childListSubs.size > 0 && m.addedNodes?.length > 0) {
            for (let j = 0; j < m.addedNodes.length; j += 1) {
              const n = m.addedNodes[j];
              if (n && !isIgnoredNode(n)) added.push(n);
            }
          }
        }
        if (added.length > 0) {
          for (const sub of childListSubs) {
            const out = sub.ignoreSelector ? added.filter((n) => !isIgnoredNode(n, sub.ignoreSelector)) : added;
            if (out.length === 0) continue;
            const copy = out.slice();
            enqueue(() => sub.cb(copy));
          }
        }
        if (sawChar && !charFlushQueued) {
          charFlushQueued = true;
          enqueue(() => {
            charFlushQueued = false;
            const batch = Array.from(pendingCharNodes);
            pendingCharNodes.clear();
            for (const sub of characterDataSubs) {
              const out = [];
              for (let i = 0; i < batch.length; i += 1) {
                const node = batch[i];
                if (!node || isIgnoredNode(node, sub.ignoreSelector)) continue;
                if (sub.filter && !sub.filter(node)) continue;
                out.push(node);
              }
              if (out.length > 0) {
                try { sub.cb(out); } catch {}
              }
            }
          });
        }
      });
      sharedObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    };
    const maybeDisconnect = () => {
      if (childListSubs.size === 0 && characterDataSubs.size === 0 && sharedObserver) {
        try { sharedObserver.disconnect(); } catch {}
        sharedObserver = null;
      }
    };
    const bus = {
      IGNORE_SELECTOR,
      ROUTE_CHANGE_EVENT,
      FRAME_BUDGET_MS,
      isIgnoredNode,
      enqueue,
      flush,
      subscribeChildList: (cb, opts = {}) => {
        if (typeof cb !== "function") return () => {};
        const sub = { cb, ignoreSelector: typeof opts.ignoreSelector === "string" ? opts.ignoreSelector : "" };
        childListSubs.add(sub);
        ensureSharedObserver();
        return () => {
          childListSubs.delete(sub);
          maybeDisconnect();
        };
      },
      subscribeCharacterData: (cb, opts = {}) => {
        if (typeof cb !== "function") return () => {};
        const sub = {
          cb,
          ignoreSelector: typeof opts.ignoreSelector === "string" ? opts.ignoreSelector : "",
          filter: typeof opts.filter === "function" ? opts.filter : null,
        };
        characterDataSubs.add(sub);
        ensureSharedObserver();
        return () => {
          characterDataSubs.delete(sub);
          maybeDisconnect();
        };
      },
      emitRouteChange: (detail) => {
        if (typeof window.dispatchEvent !== "function") return false;
        const ev =
          typeof CustomEvent === "function"
            ? new CustomEvent(ROUTE_CHANGE_EVENT, { detail: detail ?? null })
            : { type: ROUTE_CHANGE_EVENT, detail: detail ?? null };
        window.dispatchEvent(ev);
        return ev;
      },
      onRouteChange: (handler) => {
        if (typeof handler !== "function") return () => {};
        window.addEventListener(ROUTE_CHANGE_EVENT, handler);
        return () => window.removeEventListener(ROUTE_CHANGE_EVENT, handler);
      },
    };
    window.__agyDomBus = bus;
    return bus;
  }

  const agyDomBus = ensureAgyDomBus();

  let latestStatus = null;
  let lastKnownAuthedAt = 0;
  let lastStatusSeq = -1;
  let lastStatusAt = 0;
  let consecutiveUnauthedCount = 0;
  const AUTH_STATE_CACHE_KEY = "agy.authStateCache.v1";
  const AUTH_STATE_GRACE_MS = 20_000;
  let latestUsage = null;
  let latestConfig = null;
  let lastLocalModsEditAt = 0;
  let localModsSnapshot = null;
  let latestIdentity = {
    displayName: DEFAULT_DISPLAY_NAME,
    maskNativeIdentity: true,
    avatarDataUrl: FALLBACK_AVATAR_URL,
  };
  let usageFetchedAt = 0;
  let menuOpen = false;
  let openSubmenuKey = null;
  let submenuCloseTimer = null;
  let accountsTabActive = false;
  let setupDismissed = false;
  let currentAnchor = null;
  let menuError = null;
  let unsubscribeBridge = null;
  let scanScheduled = false;

  const MENU_ID = "agy-account-menu";
  const SIDEBAR_PROFILE_BAR_ID = "agy-sidebar-profile-bar";
  const CHAT_NOTE_ID = "agy-chatbar-combined-note";
  const SETTINGS_TAB_ID = "agy-settings-tab-accounts";
  const ACCOUNTS_VIEW_ID = "agy-settings-accounts-view";
  const SETTINGS_MODS_TAB_ID = "agy-settings-tab-mods";
  const MODS_VIEW_ID = "agy-settings-mods-view";
  const SETTINGS_MM_TAB_ID = "agy-settings-tab-multimonitor";
  const MM_VIEW_ID = "agy-settings-multimonitor-view";
  const DEFAULT_MODS = {
    accountSwitcher: true,
    neonModelLock: true,
    darcyIdentity: true,
    customTheme: true,
    snowEffect: true,
    onboardingBypass: true,
    instantSettings: true,
    multiMonitor: true,
    browserTabBar: true,
    tabAutocomplete: true,
    personaMod: true,
    modelFallback: false,
    orchestratorQuotaFallback: true,
    tokenmaxxing: true,
    voiceAgent: true,
  };
  const MOD_DEFINITIONS = [
    {
      id: "accountSwitcher",
      title: "Antigravity Account Switcher",
      description: "Work & personal Antigravity account pool with automatic cooldown rotation.",
    },
    {
      id: "neonModelLock",
      title: "Model Lock (Orchestrator / Neon / Helium / Hydrogen + Sonnet)",
      description: "Lock the model picker to Orchestrator, Gemini Neon/Helium/Hydrogen (Medium/Low), and Claude Sonnet (Medium/Low), defaulting to Gemini Neon (Medium).",
    },
    {
      id: "darcyIdentity",
      title: "Darcy Reed Profile Bar",
      description: "Show Darcy Reed · Ultra in the bottom-left sidebar and mask native greetings.",
    },
    {
      id: "customTheme",
      title: "Themes & Frosted Glass",
      description: "Custom color themes, frosted glass surfaces, and WebGL/canvas background shaders.",
    },
    {
      id: "snowEffect",
      title: "Holiday Snow & Frost",
      description: "Animated snow particles and composer frost cap.",
    },
    {
      id: "onboardingBypass",
      title: "Onboarding & Popup Bypass",
      description: "Skip Antigravity welcome/auth loops and auto-accept safe workspace prompts.",
    },
    {
      id: "instantSettings",
      title: "Instant Settings Injection",
      description: "Inject Settings tabs, Appearance, and profile UI immediately without idle delay.",
    },
    {
      id: "multiMonitor",
      title: "Multi-Monitor Bridge",
      description: "Bridge two taskbar-aware windows across monitors with live active/inactive chat rearrangement.",
    },
    {
      id: "browserTabBar",
      title: "Browser Tab Bar & Repositionable Sidebar",
      description: "Google-style top/bottom/left/right tab strip with folder groups, pinned tabs, drag reorder, and right-click menu.",
    },
    {
      id: "tabAutocomplete",
      title: "Tab Autocomplete",
      description: "Inline ghost-text completion in the chat composer (Tab to accept, Alt+Right for next word).",
    },
    {
      id: "personaMod",
      title: "Persona Mod & MiniMax Account",
      description: "Load estro.help personas and speak to agents via MiniMax Code OAuth (MiniMax M4) or native agent.",
    },
    {
      id: "modelFallback",
      title: "Cross-Provider Fallback & Auto-Routing",
      description: "Automatically route 429/refused requests to other providers (Kali, MiniMax, OpenCode). Off by default so selected models stay selected.",
    },
    {
      id: "orchestratorQuotaFallback",
      title: "Auto-fallback on quota exhausted",
      description: "Automatically respawn quota-exhausted (429 / RESOURCE_EXHAUSTED) subagents on the next healthy model with the same task brief.",
    },
    {
      id: "tokenmaxxing",
      title: "Tokenmaxxing Usage Sync",
      description: "Report Antigravity, MiniMax, and Kali underlying model token usage to tokenmaxxing.sh.",
    },
    {
      id: "voiceAgent",
      title: "Hey Agent (Local Voice)",
      description: "Local wake-word ('Hey Agent') dictation, voice commands, and Kokoro TTS via companion.",
    },
  ];
  const SAVED_BG_BEFORE_DISABLE_KEY = "agy.savedBgBeforeDisable.v1";
  const SNOW_MOD_STYLE_ID = "agy-mod-snow-style";

  function sanitizeModsObject(rawMods) {
    const out = { ...DEFAULT_MODS };
    if (rawMods && typeof rawMods === "object") {
      for (const key of Object.keys(DEFAULT_MODS)) {
        if (typeof rawMods[key] === "boolean") {
          out[key] = rawMods[key];
        }
      }
    }
    return out;
  }

  const MODS_CACHE_KEY = "agy.modsCache.v1";

  function readModsCache() {
    try {
      const raw = window.localStorage?.getItem(MODS_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? sanitizeModsObject(parsed) : null;
    } catch {
      return null;
    }
  }

  function writeModsCache(mods) {
    try {
      window.localStorage?.setItem(MODS_CACHE_KEY, JSON.stringify(sanitizeModsObject(mods)));
    } catch {}
  }

  function getModsState() {
    if (latestConfig?.mods && typeof latestConfig.mods === "object") {
      return sanitizeModsObject(latestConfig.mods);
    }
    return readModsCache() || { ...DEFAULT_MODS };
  }

  function isModEnabled(modId) {
    return getModsState()[modId] !== false;
  }

  function getActiveBackgroundBackup() {
    try {
      const raw = window.localStorage?.getItem(SAVED_BG_BEFORE_DISABLE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.id && parsed.id !== "none") {
          return parsed;
        }
      }
    } catch {}
    if (
      latestConfig?.background &&
      typeof latestConfig.background === "object" &&
      latestConfig.background.id &&
      latestConfig.background.id !== "none"
    ) {
      return latestConfig.background;
    }
    return { id: "threads" };
  }

  function applySnowEffectModState() {
    const enabled = isModEnabled("snowEffect");
    let styleEl = document.getElementById(SNOW_MOD_STYLE_ID);
    if (enabled) {
      if (styleEl) styleEl.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = SNOW_MOD_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent =
      '[data-testid="holiday-snow-overlay"], [data-testid="holiday-frost-overlay"] { display: none !important; }';
  }

  function syncCustomThemeModState(opts = {}) {
    const enabled = isModEnabled("customTheme");
    const engine = window.__agyBackgrounds;
    if (!enabled) {
      if (engine && typeof engine.getConfig === "function" && typeof engine.setConfig === "function") {
        const curBg = engine.getConfig();
        if (curBg && curBg.id && curBg.id !== "none") {
          try {
            window.localStorage?.setItem(SAVED_BG_BEFORE_DISABLE_KEY, JSON.stringify(curBg));
          } catch {}
        }
        if (curBg?.id !== "none") {
          engine.setConfig({ id: "none" }, { persist: false });
        }
      }
      applyCustomTheme(null, { syncNative: false, syncBg: false, persistBg: false });
      return;
    }
    const themeCfg = loadCustomTheme();
    applyCustomTheme(themeCfg, {
      syncNative: Boolean(opts.syncNative),
      syncBg: true,
      persistBg: Boolean(opts.persistBg),
    });
    if (engine && typeof engine.getConfig === "function" && typeof engine.setConfig === "function") {
      const curBg = engine.getConfig();
      if (!curBg || curBg.id === "none") {
        let hasExplicitLocalNone = false;
        try {
          const rawLocalBg = window.localStorage?.getItem("agy.customBackground.v1");
          if (rawLocalBg) {
            const parsedLocalBg = JSON.parse(rawLocalBg);
            if (parsedLocalBg && typeof parsedLocalBg === "object" && parsedLocalBg.id === "none") {
              hasExplicitLocalNone = true;
            }
          }
        } catch {}
        if (opts.restoreFromDisabled === true || !hasExplicitLocalNone) {
          const restored = getActiveBackgroundBackup();
          if (restored && restored.id && restored.id !== "none") {
            engine.setConfig(restored, { persist: false });
          }
        }
      }
    }
  }

  function ensureCustomThemeModEnabled() {
    if (isModEnabled("customTheme")) return;
    const nextMods = { ...getModsState(), customTheme: true };
    latestConfig = latestConfig && typeof latestConfig === "object" ? { ...latestConfig, mods: nextMods } : { mods: nextMods };
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      void Promise.resolve(window.agyAccountBridge.saveConfig({ mods: nextMods })).catch(() => {});
    }
    if (modsTabActive) renderModsViewContent();
  }

  function syncModsRuntime(opts = {}) {
    syncCustomThemeModState({
      syncNative: false,
      persistBg: false,
      restoreFromDisabled: Boolean(opts.restoreFromDisabled),
    });
    applySnowEffectModState();
    if (!isModEnabled("accountSwitcher")) {
      closeMenu();
      hideAccountsView();
      removeInjectedAccountsTab();
    }
    if (!isModEnabled("darcyIdentity")) {
      const bar = document.getElementById(SIDEBAR_PROFILE_BAR_ID);
      if (bar) bar.remove();
      if (currentAnchor && currentAnchor.id === SIDEBAR_PROFILE_BAR_ID) {
        currentAnchor = null;
        closeMenu();
      }
      maskNativeGreetings();
      maskSettingsDialogIdentity();
    }
    if (!isModEnabled("multiMonitor")) {
      hideMultiMonitorView();
      const mmTab = document.getElementById(SETTINGS_MM_TAB_ID);
      if (mmTab) mmTab.remove();
      window.__agyMultiMonitorUi?.destroy?.();
    } else if (window.__agyMultiMonitorUi) {
      initMultiMonitorAndTabStrip();
    }
    if (!isModEnabled("browserTabBar")) {
      window.__agyTabStrip?.destroy?.();
      tabStripAndMmBound = false;
    } else if (window.__agyTabStrip) {
      initMultiMonitorAndTabStrip();
    }
  }

  async function applyModsState(nextMods) {
    const cleanMods = sanitizeModsObject(nextMods);
    const editAt = Date.now();
    const wasCustomThemeEnabled = isModEnabled("customTheme");
    lastLocalModsEditAt = editAt;
    localModsSnapshot = { ...cleanMods };
    writeModsCache(cleanMods);
    latestConfig =
      latestConfig && typeof latestConfig === "object"
        ? { ...latestConfig, mods: cleanMods }
        : { mods: cleanMods };

    // Apply UI side effects before awaiting saveConfig so toggles stay responsive over SSH.
    syncModsRuntime({ restoreFromDisabled: Boolean(!wasCustomThemeEnabled && cleanMods.customTheme) });
    if (modsTabActive) renderModsViewContent();
    lastFullWalkAt = 0;
    runDomPass(true);

    try {
      const modsJson = JSON.stringify(cleanMods);
      window.localStorage?.setItem?.("agy.mods.v1", modsJson);
    } catch {}
    publishLocalAppearance({ mods: cleanMods });

    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      try {
        const saved = await window.agyAccountBridge.saveConfig({
          mods: cleanMods,
          fallback: { enabled: Boolean(cleanMods.modelFallback) },
        });
        if (saved && typeof saved === "object") {
          const savedMods = sanitizeModsObject(saved.mods);
          const staleResponse =
            lastLocalModsEditAt !== editAt ||
            !saved.mods ||
            Object.keys(cleanMods).some((k) => savedMods[k] !== cleanMods[k]);
          const effectiveMods =
            staleResponse && localModsSnapshot ? { ...localModsSnapshot } : savedMods;
          latestConfig = { ...saved, mods: effectiveMods };
          writeModsCache(effectiveMods);
        }
      } catch {}
    }
    try {
      void personaApiFetch?.("/_agy/fallback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: Boolean(cleanMods.modelFallback) }),
      });
    } catch {}
    try {
      void personaApiFetch?.("/_agy/orchestrator/quota-cooldowns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: cleanMods.orchestratorQuotaFallback !== false }),
      });
    } catch {}
  }

  async function setModEnabled(modId, enabled) {
    const nextMods = { ...getModsState(), [modId]: Boolean(enabled) };
    await applyModsState(nextMods);
  }

  const SETUP_BACKDROP_ID = "agy-setup-backdrop";
  const SETUP_MODAL_ID = "agy-setup-modal";
  const ADD_ACCOUNT_BACKDROP_ID = "agy-add-account-backdrop";
  const ADD_ACCOUNT_MODAL_ID = "agy-add-account-modal";

  function syncThemeClass() {
    try {
      const root = document.documentElement;
      if (root.classList.contains("agy-custom-theme-active")) {
        const isLight = root.classList.contains("agy-custom-theme-light");
        root.classList.toggle("agy-theme-dark", !isLight);
        root.classList.toggle("agy-theme-light", isLight);
        return;
      }
      const bg = getComputedStyle(document.body).backgroundColor;
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m) {
        const alpha = m[4] !== undefined ? Number(m[4]) : 1;
        if (alpha > 0.05) {
          const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
          root.classList.toggle("agy-theme-dark", lum < 128);
          root.classList.toggle("agy-theme-light", lum >= 128);
          return;
        }
      }
      const dataTheme = String(root.getAttribute("data-theme") || "").toLowerCase();
      const isLight = root.classList.contains("light") || dataTheme === "light";
      root.classList.toggle("agy-theme-dark", !isLight);
      root.classList.toggle("agy-theme-light", isLight);
    } catch {}
  }

  function getAvatarUrl() {
    const url = latestIdentity?.avatarDataUrl || FALLBACK_AVATAR_URL;
    return url.startsWith("data:image/") ? url : null;
  }

  // ---- Transparent Compact Non-Interactive Sticker Styling ----
  const STICKER_RELEASE_BASE = "https://github.com/Fracital/agentic-patches/releases/download/stickers-v1";
  const STICKER_ID_TO_GIF = [
    "file_4486138.gif","file_4486139.gif","file_4486136.gif","file_4486140.gif","file_4486137.gif",
    "file_4486135.gif","file_4486142.gif","file_4486141.gif","file_4486145.gif","file_4486144.gif",
    "file_4486143.gif","file_4486146.gif","file_4486147.gif","file_4486148.gif","file_4486149.gif",
    "file_4486150.gif","file_4486151.gif","file_4486152.gif","file_4486153.gif","file_4486154.gif",
    "file_4486155.gif","file_4486156.gif","file_4486157.gif","file_4486158.gif","file_4486159.gif",
    "file_4486161.gif","file_4486160.gif",
  ];

  function resolveStickerCdnUrl(idOrSrc) {
    const raw = String(idOrSrc ?? "").trim();
    if (!raw) return "";
    if (/^\d+$/.test(raw)) {
      const gif = STICKER_ID_TO_GIF[Number(raw)];
      return gif ? `${STICKER_RELEASE_BASE}/${gif}` : "";
    }
    const uriMatch = raw.match(/^sticker:\/\/(\d+)(?:[/?#].*)?$/i);
    if (uriMatch) {
      const gif = STICKER_ID_TO_GIF[Number(uriMatch[1])];
      return gif ? `${STICKER_RELEASE_BASE}/${gif}` : "";
    }
    const altMatch = raw.match(/^sticker\s*(\d+)$/i);
    if (altMatch) {
      const gif = STICKER_ID_TO_GIF[Number(altMatch[1])];
      return gif ? `${STICKER_RELEASE_BASE}/${gif}` : "";
    }
    const proxyMatch = raw.match(/\/_agy\/stickers\/([^/?#]+)/i);
    if (proxyMatch) {
      const seg = decodeURIComponent(proxyMatch[1]);
      if (/^\d+$/.test(seg)) {
        const gif = STICKER_ID_TO_GIF[Number(seg)];
        return gif ? `${STICKER_RELEASE_BASE}/${gif}` : "";
      }
      if (/^file_\d+\.gif$/i.test(seg)) return `${STICKER_RELEASE_BASE}/${seg}`;
    }
    const fileMatch = raw.match(/(file_44861\d+\.gif|file_\d+\.gif)/i);
    if (fileMatch) return `${STICKER_RELEASE_BASE}/${fileMatch[1]}`;
    return "";
  }

  function resolveStickerProxyUrl(idOrSrc) {
    let base = "";
    const tryBase = (raw) => {
      if (base || typeof raw !== "string") return;
      const clean = raw.trim().replace(/\/+$/, "");
      if (/^https?:\/\/[^/\s]+/i.test(clean)) base = clean;
    };
    const tryPort = (val) => {
      if (base) return;
      const p = Number(val || 0);
      if (Number.isFinite(p) && p > 0 && p <= 65535) base = `http://127.0.0.1:${p}`;
    };
    if (typeof window !== "undefined") {
      tryBase(window.__agyPersonaProxyBase);
      tryPort(window.__agyDiscoveredProxyPort);
    }
    if (typeof lastWorkingPersonaProxyBase === "string") tryBase(lastWorkingPersonaProxyBase);
    if (typeof latestStatus === "object" && latestStatus) {
      tryPort(latestStatus.localCloudCodePort);
      tryPort(latestStatus.cloudCodePort);
    }
    try {
      if (!base && typeof window !== "undefined" && window.localStorage) {
        const key =
          typeof LOCAL_PROXY_BASE_STORAGE_KEY === "string"
            ? LOCAL_PROXY_BASE_STORAGE_KEY
            : "agy.localPersonaProxyBase.v1";
        tryBase(window.localStorage.getItem(key) || "");
      }
    } catch {}
    if (!base) {
      base =
        typeof DEFAULT_PERSONA_PROXY_BASE === "string"
          ? DEFAULT_PERSONA_PROXY_BASE
          : "http://127.0.0.1:29413";
    }

    const raw = String(idOrSrc ?? "").trim();
    if (!raw) return "";
    if (/^\d+$/.test(raw)) {
      return `${base}/_agy/stickers/${Number(raw)}`;
    }
    const uriMatch = raw.match(/^sticker:\/\/(\d+)(?:[/?#].*)?$/i);
    if (uriMatch) {
      return `${base}/_agy/stickers/${Number(uriMatch[1])}`;
    }
    const altMatch = raw.match(/^sticker\s*(\d+)$/i);
    if (altMatch) {
      return `${base}/_agy/stickers/${Number(altMatch[1])}`;
    }
    const proxyMatch = raw.match(/\/_agy\/stickers\/([^/?#]+)/i);
    if (proxyMatch) {
      return `${base}/_agy/stickers/${proxyMatch[1]}`;
    }
    const fileMatch = raw.match(/(file_44861\d+\.gif|file_\d+\.gif)/i);
    if (fileMatch) {
      return `${base}/_agy/stickers/${fileMatch[1]}`;
    }
    const cleanFile = raw.split(/[?#]/)[0].split(/[\\/]/).pop() || raw;
    return `${base}/_agy/stickers/${encodeURIComponent(cleanFile)}`;
  }

  function refreshStickerProxyUrls(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return 0;
    let updated = 0;
    const imgs = root.querySelectorAll('img[data-agy-sticker="1"], img[src*="/_agy/stickers/"]');
    for (let i = 0; i < imgs.length; i += 1) {
      const img = imgs[i];
      if (img.complete === true && Number(img.naturalWidth) > 0) {
        continue;
      }
      const curSrc = img.getAttribute?.("src") || "";
      const proxyMatch = curSrc.match(/\/_agy\/stickers\/([^/?#]+)/i);
      const target = proxyMatch ? proxyMatch[1] : resolveStickerFallbackTarget(curSrc, img.getAttribute?.("alt") || "");
      if (!target) continue;
      const nextUrl = resolveStickerProxyUrl(target);
      if (nextUrl && curSrc !== nextUrl) {
        if (img.dataset) img.dataset.agyStickerErrStep = "0";
        img.setAttribute("src", nextUrl);
        updated += 1;
      }
    }
    return updated;
  }

  function isStickerImg(img) {
    if (!img) return false;
    if (typeof HTMLImageElement !== "undefined") {
      if (!(img instanceof HTMLImageElement)) return false;
    } else if (String(img.tagName || "").toUpperCase() !== "IMG") {
      return false;
    }
    const src = img.getAttribute?.("src") || "";
    const alt = (img.getAttribute?.("alt") || "").trim().toLowerCase();
    return (
      /^sticker:\/\/\d+/i.test(src) ||
      src.includes("/_agy/stickers/") ||
      /file_44861\d+\.gif/i.test(src) ||
      /\.gemini\/antigravity\/brain\/.*file_\d+\.gif/i.test(src) ||
      src.includes("NekoWaifu") ||
      src.includes("agentic-patches/stickers") ||
      src.includes("/stickers/") ||
      /^sticker\b/i.test(alt)
    );
  }

  function isStickerCaptionText(text, altLower) {
    const clean = String(text || "").trim().toLowerCase();
    if (!clean) return false;
    if (/^sticker\s*\d+$/.test(clean)) return true;
    if (clean.length <= 48 && /^sticker\b/.test(clean)) return true;
    if (/^file_\d+\.gif$/i.test(clean)) return true;
    if (altLower && clean === altLower) return true;
    return false;
  }

  function blockStickerInteraction(ev) {
    ev.preventDefault();
    ev.stopPropagation();
  }

  function hideStickerCaptionsIn(container, altLower) {
    if (!container || !container.querySelectorAll) return;
    for (const el of container.querySelectorAll("figcaption, span, p, div, small")) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.querySelector("img")) continue;
      if (isStickerCaptionText(el.textContent, altLower)) {
        el.setAttribute("data-agy-sticker-caption", "1");
      }
    }
  }

  const stickerStyledParent = new WeakMap();

  function markStickerWrap(el) {
    if (!(el instanceof HTMLElement)) return;
    const alreadyMarked = el.getAttribute("data-agy-sticker-wrap") === "1";
    if (!alreadyMarked) {
      el.setAttribute("data-agy-sticker-wrap", "1");
      el.draggable = false;
      el.setAttribute("draggable", "false");
      if (el.style) {
        el.style.border = "0";
        el.style.outline = "0";
        el.style.background = "transparent";
        el.style.backgroundColor = "transparent";
        el.style.borderColor = "transparent";
        el.style.boxShadow = "none";
      }
    }
    if (el.dataset?.agyStickerBound !== "1") {
      if (el.dataset) el.dataset.agyStickerBound = "1";
      el.addEventListener("click", blockStickerInteraction, true);
      el.addEventListener("dragstart", blockStickerInteraction, true);
    }
  }

  function resolveStickerFallbackTarget(src, alt) {
    const curSrc = String(src || "");
    if (curSrc.includes("/_agy/stickers/")) {
      const m = curSrc.match(/\/_agy\/stickers\/([^/?#]+)/i);
      if (m && resolveStickerProxyUrl(m[1]) !== curSrc) return m[1];
      return "";
    }
    const uriMatch = curSrc.match(/^sticker:\/\/(\d+)(?:[/?#].*)?$/i);
    if (uriMatch) return uriMatch[1];
    const fileMatch = curSrc.match(/(file_44861\d+\.gif|file_\d+\.gif)/i);
    if (fileMatch) return fileMatch[1];
    const altMatch = String(alt || "").trim().match(/^sticker\s*(\d+)$/i);
    if (altMatch) return altMatch[1];
    return "";
  }

  function styleSticker(img) {
    if (!isStickerImg(img)) return;
    const rawSrc = img.getAttribute?.("src") || "";
    const rawAlt = (img.getAttribute?.("alt") || "").trim();
    const stickerUriMatch = rawSrc.match(/^sticker:\/\/(\d+)(?:[/?#].*)?$/i);
    if (stickerUriMatch) {
      const proxyUrl = resolveStickerProxyUrl(stickerUriMatch[1]);
      if (proxyUrl && rawSrc !== proxyUrl) {
        img.setAttribute("src", proxyUrl);
      }
      if (!rawAlt) {
        img.setAttribute("alt", `Sticker ${Number(stickerUriMatch[1])}`);
      }
    }

    const applyStickerErrorFallback = () => {
      const curSrc = img.getAttribute?.("src") || "";
      const curAlt = img.getAttribute?.("alt") || "";
      const step = Number((img.dataset && img.dataset.agyStickerErrStep) || 0);
      if (step < 1) {
        const target = resolveStickerFallbackTarget(curSrc, curAlt);
        if (target) {
          const fallbackUrl = resolveStickerProxyUrl(target);
          if (fallbackUrl && curSrc !== fallbackUrl) {
            if (img.dataset) img.dataset.agyStickerErrStep = "1";
            img.setAttribute("src", fallbackUrl);
            return true;
          }
        }
      }
      if (step < 2) {
        const cdnUrl = resolveStickerCdnUrl(curSrc) || resolveStickerCdnUrl(curAlt);
        if (cdnUrl && curSrc !== cdnUrl) {
          if (img.dataset) img.dataset.agyStickerErrStep = "2";
          img.setAttribute("src", cdnUrl);
          return true;
        }
      }
      if (step < 3) {
        const target = resolveStickerFallbackTarget(curSrc, curAlt) || curAlt;
        const proxyRetryBase = resolveStickerProxyUrl(target);
        const cdnRetry = resolveStickerCdnUrl(curSrc) || resolveStickerCdnUrl(curAlt);
        const retryUrl = proxyRetryBase ? `${proxyRetryBase}?_r=1` : cdnRetry;
        if (retryUrl && typeof setTimeout === "function") {
          if (img.dataset) img.dataset.agyStickerErrStep = "3";
          setTimeout(() => {
            if (img.isConnected !== false && img.complete && Number(img.naturalWidth) === 0) {
              img.setAttribute("src", retryUrl);
            }
          }, 1500);
          return true;
        }
      }
      return false;
    };

    if (img.dataset && img.dataset.agyStickerFallback !== "1" && typeof img.addEventListener === "function") {
      img.dataset.agyStickerFallback = "1";
      img.addEventListener("error", () => {
        applyStickerErrorFallback();
      });
      img.addEventListener("load", () => {
        if (img.dataset) img.dataset.agyStickerErrStep = "0";
      });
    }

    if (img.complete === true && img.naturalWidth === 0) {
      applyStickerErrorFallback();
    }

    const parent = img.parentElement;
    if (img.getAttribute("data-agy-sticker") === "1" && stickerStyledParent.get(img) === parent) {
      return;
    }
    const altLower = (img.getAttribute("alt") || "").trim().toLowerCase();
    img.setAttribute("data-agy-sticker", "1");
    stickerStyledParent.set(img, parent);
    img.draggable = false;
    img.setAttribute("draggable", "false");
    if (img.hasAttribute("title")) img.removeAttribute("title");

    let outerWrap = null;
    let highestVisited = null;
    let node = parent;
    for (let depth = 0; node && depth <= 4; depth += 1) {
      if (
        node.closest &&
        (node.closest(`#${MENU_ID}`) || node.closest(`#${ACCOUNTS_VIEW_ID}`))
      ) {
        break;
      }
      const tag = node.tagName;
      const role = (node.getAttribute("role") || "").toLowerCase();
      const cls = String(node.className || "");
      const styleAttr = node.getAttribute("style") || "";
      const isMessageRoot =
        tag === "ARTICLE" ||
        cls.includes("prose") ||
        cls.includes("markdown") ||
        /message/i.test(node.getAttribute("data-testid") || "");
      if (isMessageRoot) break;

      highestVisited = node;

      const isInteractiveWrap = tag === "FIGURE" || tag === "BUTTON" || tag === "A" || role === "button";
      const trimmedText = (node.textContent || "").trim();
      const isStickerOnlyContainer =
        node.querySelectorAll("img").length === 1 &&
        (trimmedText === "" || isStickerCaptionText(trimmedText, altLower));

      if (isInteractiveWrap || isStickerOnlyContainer) {
        markStickerWrap(node);
        outerWrap = node;
      } else if (
        cls.includes("bg-") ||
        cls.includes("rounded") ||
        cls.includes("border") ||
        styleAttr.includes("background")
      ) {
        node.style.border = "0";
        node.style.outline = "0";
        node.style.background = "transparent";
        node.style.backgroundColor = "transparent";
        node.style.borderColor = "transparent";
        node.style.boxShadow = "none";
      }
      node = node.parentElement;
    }

    // Run caption scan once at the outermost non-message container instead of once per ancestor depth.
    if (highestVisited) {
      hideStickerCaptionsIn(highestVisited, altLower);
    }

    const sibling = img.nextElementSibling;
    if (sibling instanceof HTMLElement && !sibling.querySelector("img") && isStickerCaptionText(sibling.textContent, altLower)) {
      sibling.setAttribute("data-agy-sticker-caption", "1");
    }

    if (outerWrap instanceof HTMLElement) {
      const wrapNext = outerWrap.nextElementSibling;
      if (wrapNext instanceof HTMLElement && !wrapNext.querySelector("img") && isStickerCaptionText(wrapNext.textContent, altLower)) {
        wrapNext.setAttribute("data-agy-sticker-caption", "1");
      }
    }
  }

  function shouldSkipStickerTextParent(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = String(el.tagName || "").toUpperCase();
    if (
      tag === "CODE" ||
      tag === "PRE" ||
      tag === "TEXTAREA" ||
      tag === "INPUT" ||
      tag === "SCRIPT" ||
      tag === "STYLE"
    ) {
      return true;
    }
    if (el.isContentEditable || el.getAttribute?.("contenteditable") === "true") {
      return true;
    }
    const menuId = typeof MENU_ID === "string" ? MENU_ID : "agy-account-menu";
    const accountsId = typeof ACCOUNTS_VIEW_ID === "string" ? ACCOUNTS_VIEW_ID : "agy-settings-accounts-view";
    const modsId = typeof MODS_VIEW_ID === "string" ? MODS_VIEW_ID : "agy-settings-mods-view";
    if (
      typeof el.closest === "function" &&
      el.closest(
        `code, pre, textarea, input, script, style, [contenteditable], [role="textbox"], .ProseMirror, [data-lexical-editor="true"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [cmdk-list], [cmdk-item], [data-radix-popper-content-wrapper], #${menuId}, #${accountsId}, #${modsId}`
      )
    ) {
      return true;
    }
    return false;
  }

  function replaceStickerTokensInTextNode(textNode) {
    if (!textNode || textNode.nodeType !== 3) return 0;
    const text = String(textNode.nodeValue || "");
    if (!text.includes("[sticker:")) return 0;
    const parent = textNode.parentElement || textNode.parentNode;
    if (!parent || shouldSkipStickerTextParent(parent)) return 0;
    const doc = textNode.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.createDocumentFragment !== "function") return 0;

    const re = /\[sticker:(\d+)\]/g;
    let match = null;
    let lastIdx = 0;
    let replaced = 0;
    const frag = doc.createDocumentFragment();
    const createdImgs = [];
    while ((match = re.exec(text)) !== null) {
      const idNum = Number(match[1]);
      if (!Number.isInteger(idNum) || idNum < 0 || idNum > 26) continue;
      if (match.index > lastIdx) {
        frag.appendChild(doc.createTextNode(text.slice(lastIdx, match.index)));
      }
      const img = doc.createElement("img");
      img.setAttribute("data-agy-sticker", "1");
      img.setAttribute("src", resolveStickerProxyUrl(idNum));
      img.setAttribute("alt", `Sticker ${idNum}`);
      img.setAttribute("draggable", "false");
      img.draggable = false;
      frag.appendChild(img);
      createdImgs.push(img);
      lastIdx = match.index + match[0].length;
      replaced += 1;
    }
    if (replaced === 0) return 0;
    if (lastIdx < text.length) {
      frag.appendChild(doc.createTextNode(text.slice(lastIdx)));
    }
    parent.replaceChild(frag, textNode);
    for (let i = 0; i < createdImgs.length; i += 1) {
      styleSticker(createdImgs[i]);
    }
    return replaced;
  }

  function shouldSkipStickerContainer(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = String(el.tagName || "").toUpperCase();
    if (
      tag === "PRE" ||
      tag === "TEXTAREA" ||
      tag === "INPUT" ||
      tag === "SCRIPT" ||
      tag === "STYLE"
    ) {
      return true;
    }
    if (el.isContentEditable || el.getAttribute?.("contenteditable") === "true") {
      return true;
    }
    const menuId = typeof MENU_ID === "string" ? MENU_ID : "agy-account-menu";
    const accountsId = typeof ACCOUNTS_VIEW_ID === "string" ? ACCOUNTS_VIEW_ID : "agy-settings-accounts-view";
    const modsId = typeof MODS_VIEW_ID === "string" ? MODS_VIEW_ID : "agy-settings-mods-view";
    if (
      typeof el.closest === "function" &&
      el.closest(
        `pre, textarea, input, script, style, [contenteditable], [role="textbox"], .ProseMirror, [data-lexical-editor="true"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"], [cmdk-list], [cmdk-item], [data-radix-popper-content-wrapper], #${menuId}, #${accountsId}, #${modsId}`
      )
    ) {
      return true;
    }
    return false;
  }

  function unwrapInlineStickerCodeEl(codeEl) {
    if (!codeEl || codeEl.nodeType !== 1) return 0;
    if (String(codeEl.tagName || "").toUpperCase() !== "CODE") return 0;
    if (shouldSkipStickerContainer(codeEl)) return 0;
    if (codeEl.firstElementChild) return 0;
    const rawText = String(codeEl.textContent || "");
    if (!rawText.includes("[sticker:")) return 0;
    // Only unwrap standalone inline sticker tokens so real code snippets stay intact.
    if (!/^(?:\s*\[sticker:\d+\]\s*)+$/.test(rawText)) return 0;
    const parent = codeEl.parentElement || codeEl.parentNode;
    if (!parent || shouldSkipStickerTextParent(parent)) return 0;
    const doc = codeEl.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.createDocumentFragment !== "function") return 0;

    const re = /\[sticker:(\d+)\]/g;
    const matches = [];
    let match = null;
    while ((match = re.exec(rawText)) !== null) {
      const idNum = Number(match[1]);
      if (!Number.isInteger(idNum) || idNum < 0 || idNum > 26) return 0;
      matches.push({ index: match.index, length: match[0].length, idNum });
    }
    if (matches.length === 0) return 0;

    const frag = doc.createDocumentFragment();
    const createdImgs = [];
    let lastIdx = 0;
    for (let i = 0; i < matches.length; i += 1) {
      const m = matches[i];
      if (m.index > lastIdx) {
        const between = rawText.slice(lastIdx, m.index);
        if (between) frag.appendChild(doc.createTextNode(between));
      }
      const img = doc.createElement("img");
      img.setAttribute("data-agy-sticker", "1");
      img.setAttribute("src", resolveStickerProxyUrl(m.idNum));
      img.setAttribute("alt", `Sticker ${m.idNum}`);
      img.setAttribute("draggable", "false");
      img.draggable = false;
      frag.appendChild(img);
      createdImgs.push(img);
      lastIdx = m.index + m.length;
    }
    if (lastIdx < rawText.length) {
      const trailing = rawText.slice(lastIdx);
      if (trailing) frag.appendChild(doc.createTextNode(trailing));
    }
    parent.replaceChild(frag, codeEl);
    for (let i = 0; i < createdImgs.length; i += 1) {
      styleSticker(createdImgs[i]);
    }
    return createdImgs.length;
  }

  function scanStickerTokensInRoot(root) {
    const doc =
      root && root.nodeType === 9
        ? root
        : root?.ownerDocument || (typeof document !== "undefined" ? document : null);
    const walkRoot = root && root.nodeType === 9 ? root.body || root.documentElement : root;
    if (!walkRoot) return 0;
    if (walkRoot.nodeType === 3) {
      const replaced = replaceStickerTokensInTextNode(walkRoot);
      if (replaced > 0) return replaced;
      return unwrapInlineStickerCodeEl(walkRoot.parentElement || walkRoot.parentNode);
    }
    if (walkRoot.nodeType !== 1) return 0;
    if (String(walkRoot.tagName || "").toUpperCase() === "CODE") {
      return unwrapInlineStickerCodeEl(walkRoot);
    }
    if (shouldSkipStickerTextParent(walkRoot)) return 0;
    let count = 0;
    if (typeof walkRoot.querySelectorAll === "function") {
      const codeEls = walkRoot.querySelectorAll("code");
      for (let i = 0; i < codeEls.length; i += 1) {
        count += unwrapInlineStickerCodeEl(codeEls[i]);
      }
    }
    if (!doc || typeof doc.createTreeWalker !== "function") return count;
    const showText = typeof NodeFilter !== "undefined" ? NodeFilter.SHOW_TEXT : 4;
    const walker = doc.createTreeWalker(walkRoot, showText);
    const targets = [];
    let cur = walker.nextNode();
    while (cur) {
      if (cur.nodeValue && cur.nodeValue.includes("[sticker:")) {
        targets.push(cur);
      }
      cur = walker.nextNode();
    }
    for (let i = 0; i < targets.length; i += 1) {
      count += replaceStickerTokensInTextNode(targets[i]);
    }
    return count;
  }

  function hideJohnBookArtifactPills(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return 0;
    let hidden = 0;
    const jbTextRe = /^(?:john\s*book(?:\.html)?|john-book(?:\.html)?)$/i;
    const candidates = root.querySelectorAll(
      'button, [role="button"], a:not([href^="sidecar://"]), [class*="rounded"][class*="border"]'
    );
    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (!el || el.getAttribute?.("data-agy-hidden-jb-artifact") === "1") continue;
      if (el.closest?.('[data-agy-hidden-jb-artifact="1"]')) continue;
      if (el.closest?.('[data-agy-persona-list="1"], #agy-settings-accounts-view, #agy-settings-mods-view, #agy-account-menu')) {
        continue;
      }
      if (el.querySelector?.('a[href^="sidecar://"]')) continue;
      const txt = String(el.textContent || "").trim().replace(/\s+/g, " ");
      if (!jbTextRe.test(txt)) continue;
      const hasCodeIcon = Boolean(
        el.querySelector?.("svg") || /\bcode\b/i.test(String(el.innerHTML || ""))
      );
      if (!hasCodeIcon) continue;

      let target = el;
      let cur = el.parentElement;
      for (let depth = 0; depth < 4 && cur; depth += 1) {
        const tag = String(cur.tagName || "").toUpperCase();
        if (
          cur === document.body ||
          cur === document.documentElement ||
          tag === "MAIN" ||
          tag === "SECTION" ||
          tag === "ARTICLE"
        ) {
          break;
        }
        if (cur.querySelector?.('a[href^="sidecar://"]')) break;
        const pTxt = String(cur.textContent || "").trim().replace(/\s+/g, " ");
        if (!jbTextRe.test(pTxt)) break;
        target = cur;
        cur = cur.parentElement;
      }

      if (target.style?.setProperty) {
        target.style.setProperty("display", "none", "important");
      }
      target.setAttribute?.("data-agy-hidden-jb-artifact", "1");
      hidden += 1;
    }
    return hidden;
  }

  function scanStickersInNode(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      replaceStickerTokensInTextNode(node);
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === "IMG") {
      styleSticker(node);
      return;
    }
    hideJohnBookArtifactPills(node);
    scanStickerTokensInRoot(node);
    if (typeof node.querySelectorAll !== "function") return;
    const imgs = node.querySelectorAll("img");
    for (let i = 0; i < imgs.length; i += 1) {
      const img = imgs[i];
      if (img instanceof HTMLImageElement) styleSticker(img);
    }
  }

  function scanStickers(root = document) {
    if (!root || !root.querySelectorAll) return;
    hideJohnBookArtifactPills(root);
    scanStickerTokensInRoot(root);
    for (const img of root.querySelectorAll("img")) {
      if (!(img instanceof HTMLImageElement)) continue;
      if (img.getAttribute("data-agy-sticker") === "1") {
        if (stickerStyledParent.get(img) !== img.parentElement) {
          styleSticker(img);
        }
      } else {
        styleSticker(img);
      }
    }
  }

  // ---- /blunt-rotation Slash-Command Menu Enhancer ----
  const SLASH_MENU_CONTAINER_SELECTOR =
    '[role="listbox"], [role="menu"], [cmdk-list], [data-testid*="slash"], [data-testid*="command-menu"]';
  const SLASH_MENU_EXPLICIT_ITEM_SELECTOR =
    '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [cmdk-item], [data-radix-collection-item]';
  const SLASH_MENU_FALLBACK_ITEM_SELECTOR = "li, button";
  const BLUNT_ROTATION_CMD_START_RE = /^\/?blunt-rotation(?=$|[\s:.,;)\]}]|[A-Z])/;
  const BLUNT_ROTATION_CMD_RE = /(?:^|[\s/])blunt-rotation(?=$|[\s:.,;)\]}])/i;

  function isBluntRotationCommandText(text) {
    const clean = String(text || "").trim();
    if (!clean || clean.length > 260) return false;
    return BLUNT_ROTATION_CMD_START_RE.test(clean) || BLUNT_ROTATION_CMD_RE.test(clean);
  }

  function markBluntRotationSlashItem(item) {
    if (!item || item.nodeType !== 1) return false;
    if (item.closest?.(`#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}`)) return false;
    const text = String(item.textContent || "").trim();
    if (isBluntRotationCommandText(text)) {
      if (item.getAttribute("data-agy-blunt-slash") !== "1") {
        item.setAttribute("data-agy-blunt-slash", "1");
        return true;
      }
      return false;
    }
    if (item.hasAttribute("data-agy-blunt-slash")) {
      item.removeAttribute("data-agy-blunt-slash");
    }
    return false;
  }

  function enhanceBluntRotationSlashItems(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return 0;
    let marked = 0;
    const seen = new Set();

    const processItem = (item) => {
      if (!item || seen.has(item)) return;
      seen.add(item);
      if (markBluntRotationSlashItem(item)) marked += 1;
    };

    const processContainer = (container) => {
      if (!container || container.nodeType !== 1) return;
      if (container.closest?.(`#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}`)) return;
      const explicitItems = container.querySelectorAll(SLASH_MENU_EXPLICIT_ITEM_SELECTOR);
      if (explicitItems.length > 0) {
        for (let i = 0; i < explicitItems.length; i += 1) {
          processItem(explicitItems[i]);
        }
        return;
      }
      const fallbackItems = container.querySelectorAll(SLASH_MENU_FALLBACK_ITEM_SELECTOR);
      for (let i = 0; i < fallbackItems.length; i += 1) {
        const el = fallbackItems[i];
        if (el.tagName === "LI" && el.querySelector?.("button, li")) continue;
        processItem(el);
      }
    };

    if (root.nodeType === 1) {
      if (root.matches?.(SLASH_MENU_EXPLICIT_ITEM_SELECTOR)) {
        processItem(root);
        return marked;
      }
      if (root.matches?.(SLASH_MENU_CONTAINER_SELECTOR)) {
        processContainer(root);
        return marked;
      }
    }

    const containers = root.querySelectorAll(SLASH_MENU_CONTAINER_SELECTOR);
    if (containers.length > 0) {
      for (let i = 0; i < containers.length; i += 1) {
        processContainer(containers[i]);
      }
      return marked;
    }

    const looseOptions = root.querySelectorAll(SLASH_MENU_EXPLICIT_ITEM_SELECTOR);
    for (let i = 0; i < looseOptions.length; i += 1) {
      processItem(looseOptions[i]);
    }
    return marked;
  }

  // ---- Formatting & Avatar Helpers ----
  function avatarColorFor(text) {
    let hash = 0;
    const s = String(text || "?");
    for (let i = 0; i < s.length; i += 1) {
      hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    }
    return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
  }

  function formatCooldown(sec) {
    const total = Math.max(0, Math.ceil(Number(sec) || 0));
    if (!total) return "";
    if (total < 60) return `${total}s`;
    const d = Math.floor(total / 86400);
    const h = Math.floor((total % 86400) / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }

  function stampCooldownBadge(el, untilMs, prefix = "Cooldown ") {
    if (!el) return;
    const targetMs = Number(untilMs);
    if (!Number.isFinite(targetMs) || targetMs <= Date.now()) return;
    const remSec = Math.max(1, Math.ceil((targetMs - Date.now()) / 1000));
    el.setAttribute("data-agy-cooldown-until-ms", String(Math.round(targetMs)));
    el.setAttribute("data-agy-cooldown-prefix", prefix);
    el.textContent = `${prefix}${formatCooldown(remSec)}`;
  }

  function formatPct(frac) {
    if (typeof frac !== "number" || !Number.isFinite(frac)) return "--";
    return `${Math.max(0, Math.min(100, Math.round(frac * 100)))}%`;
  }

  // ---- Bridge Data Loading ----
  function statusHasAuthedProfiles(status) {
    if (!status || typeof status !== "object") return false;
    if (typeof status.activeEmail === "string" && status.activeEmail.trim()) {
      return true;
    }
    const profiles = Array.isArray(status.profiles) ? status.profiles : [];
    return profiles.some((p) => p && p.hasCredentials);
  }

  function readCachedAuthStateFresh() {
    try {
      const raw = window.sessionStorage?.getItem(AUTH_STATE_CACHE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.authed !== true) return false;
      const at = Number(parsed.at || 0);
      return Number.isFinite(at) && at > 0 && Date.now() - at < AUTH_STATE_GRACE_MS;
    } catch {
      return false;
    }
  }

  function writeCachedAuthState(authed, email = "") {
    try {
      if (authed) {
        window.sessionStorage?.setItem(
          AUTH_STATE_CACHE_KEY,
          JSON.stringify({ authed: true, at: Date.now(), email: String(email || "") })
        );
      } else {
        window.sessionStorage?.removeItem(AUTH_STATE_CACHE_KEY);
      }
    } catch {}
  }

  // Guard against stale, out-of-order, or transient empty status snapshots flipping an authed session to signed out.
  function applyStatusSnapshot(nextState, opts = {}) {
    if (!nextState || typeof nextState !== "object") return latestStatus;
    const explicitMutation = Boolean(opts && opts.explicitMutation);
    const nextSeq = typeof nextState.statusSeq === "number" && Number.isFinite(nextState.statusSeq)
      ? nextState.statusSeq
      : null;
    const nextAt = typeof nextState.statusAt === "number" && Number.isFinite(nextState.statusAt)
      ? nextState.statusAt
      : null;
    if (!explicitMutation && latestStatus) {
      if (nextSeq !== null && lastStatusSeq >= 0 && nextSeq < lastStatusSeq) {
        return latestStatus;
      }
      if (nextAt !== null && lastStatusAt > 0 && nextAt < lastStatusAt - 500) {
        return latestStatus;
      }
    }

    const nextAuthed = statusHasAuthedProfiles(nextState);
    const prevAuthed = statusHasAuthedProfiles(latestStatus);
    const now = Date.now();

    if (nextAuthed) {
      consecutiveUnauthedCount = 0;
      lastKnownAuthedAt = now;
      writeCachedAuthState(true, nextState.activeEmail || "");
      if (nextSeq !== null && nextSeq > lastStatusSeq) lastStatusSeq = nextSeq;
      if (nextAt !== null && nextAt > lastStatusAt) lastStatusAt = nextAt;
      latestStatus = nextState;
      if (nextState?.localCloudCodePort || nextState?.cloudCodePort) refreshStickerProxyUrls();
      return latestStatus;
    }

    if (explicitMutation) {
      consecutiveUnauthedCount = 0;
      lastKnownAuthedAt = 0;
      writeCachedAuthState(false);
      if (nextSeq !== null) lastStatusSeq = Math.max(lastStatusSeq, nextSeq);
      if (nextAt !== null) lastStatusAt = Math.max(lastStatusAt, nextAt);
      latestStatus = nextState;
      if (nextState?.localCloudCodePort || nextState?.cloudCodePort) refreshStickerProxyUrls();
      return latestStatus;
    }

    if (prevAuthed) {
      consecutiveUnauthedCount += 1;
      if (consecutiveUnauthedCount < 2 || now - lastKnownAuthedAt < AUTH_STATE_GRACE_MS) {
        return latestStatus;
      }
      lastKnownAuthedAt = 0;
      writeCachedAuthState(false);
    }

    if (nextSeq !== null && nextSeq > lastStatusSeq) lastStatusSeq = nextSeq;
    if (nextAt !== null && nextAt > lastStatusAt) lastStatusAt = nextAt;
    latestStatus = nextState;
    if (nextState?.localCloudCodePort || nextState?.cloudCodePort) refreshStickerProxyUrls();
    return latestStatus;
  }

  async function refreshStatus() {
    const bridge = window.agyAccountBridge;
    if (!bridge || typeof bridge.getStatus !== "function") return null;
    try {
      const fetched = await bridge.getStatus();
      applyStatusSnapshot(fetched);
      if (!cachedPersonaState) void refreshPersonaStateCache?.();
      if (!cachedProvidersState) void refreshProvidersStateCache?.();
      if (!cachedTokenmaxxingState) void refreshTokenmaxxingStateCache?.();
      return latestStatus;
    } catch {
      return latestStatus;
    }
  }

  async function refreshConfigAndIdentity() {
    const bridge = window.agyAccountBridge;
    if (!bridge) return;
    if (typeof bridge.getConfig === "function") {
      try {
        const fetched = await bridge.getConfig();
        if (fetched && typeof fetched === "object") {
          if (localModsSnapshot && Date.now() - lastLocalModsEditAt < 4000) {
            latestConfig = { ...fetched, mods: { ...localModsSnapshot } };
          } else {
            latestConfig = fetched;
            if (fetched.mods && typeof fetched.mods === "object") {
              writeModsCache(fetched.mods);
            }
          }
        }
      } catch {}
    }
    if (typeof bridge.getIdentity === "function") {
      try {
        const id = await bridge.getIdentity();
        if (id && typeof id === "object") {
          latestIdentity = {
            displayName: id.displayName || DEFAULT_DISPLAY_NAME,
            maskNativeIdentity: id.maskNativeIdentity !== false,
            avatarDataUrl: id.avatarDataUrl || FALLBACK_AVATAR_URL,
          };
        }
      } catch {}
    }
  }

  let usageRefreshInFlight = null;
  let usageRefreshForceInFlight = false;

  async function refreshUsage(force = false) {
    const bridge = window.agyAccountBridge;
    if (!bridge || typeof bridge.getUsage !== "function") return null;
    if (!force && latestUsage && Date.now() - usageFetchedAt < 45_000) {
      return latestUsage;
    }
    if (usageRefreshInFlight && (!force || usageRefreshForceInFlight)) {
      return usageRefreshInFlight;
    }
    usageRefreshForceInFlight = Boolean(force);
    const run = (async () => {
      try {
        latestUsage = await bridge.getUsage({ forceRefresh: force, force });
        usageFetchedAt = Date.now();
        return latestUsage;
      } catch {
        return latestUsage;
      } finally {
        if (usageRefreshInFlight === run) {
          usageRefreshInFlight = null;
          usageRefreshForceInFlight = false;
        }
      }
    })();
    usageRefreshInFlight = run;
    return run;
  }

  function applyOptimisticProfileMutation(profile, patch) {
    if (!latestStatus || !Array.isArray(latestStatus.profiles) || !profile) return;
    const targetName = String(profile.name || "").trim().toLowerCase();
    const targetEmail = String(profile.email || "").trim().toLowerCase();
    const targetProvider = getProfileProviderId(profile);
    const nextProfiles = latestStatus.profiles.map((p) => {
      if (!p) return p;
      const pName = String(p.name || "").trim().toLowerCase();
      const pEmail = String(p.email || "").trim().toLowerCase();
      const sameProvider = getProfileProviderId(p) === targetProvider;
      const matches =
        (targetName && pName === targetName) ||
        (sameProvider && targetEmail && targetEmail.includes("@") && pEmail === targetEmail);
      if (patch.active === true) {
        if (matches) return { ...p, active: true, inPool: true };
        return sameProvider ? { ...p, active: false } : p;
      }
      if (!matches) return p;
      return { ...p, ...patch };
    });
    latestStatus = {
      ...latestStatus,
      ...(patch.active === true
        ? { activeProfile: profile.name, activeEmail: profile.email || latestStatus.activeEmail }
        : {}),
      profiles: nextProfiles,
    };
  }

  function computeAccountListSignature() {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    const mixStr = (s) => {
      const str = String(s ?? "");
      for (let i = 0; i < str.length; i += 1) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
        h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
      }
      h1 = Math.imul(h1 ^ 0xff, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ 0xff, 0x85ebca6b) >>> 0;
    };
    const mixInt = (n) => {
      const v = n | 0;
      h1 = Math.imul(h1 ^ v, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (v >>> 16), 0x85ebca6b) >>> 0;
    };

    const profiles = Array.isArray(latestStatus?.profiles) ? latestStatus.profiles : [];
    const active = String(latestStatus?.activeProfile || "");
    const activePlan = getActiveAccountPlanLabel();
    mixStr(active);
    mixStr(activePlan);
    mixStr(menuError || "");
    mixInt(latestStatus?.autoSwitch === false ? 0 : 1);
    mixInt(profiles.length);

    for (let i = 0; i < profiles.length; i += 1) {
      const p = profiles[i];
      if (!p) {
        mixInt(-1);
        continue;
      }
      mixStr(p.name || "");
      mixStr(p.email || "");
      mixStr(getProfileNickname(p));
      mixStr(getProfilePlanLabel(p) || "");
      mixStr(p.authMethod || "");
      mixInt(
        (p.hasCredentials ? 1 : 0) |
          (p.inPool === false ? 0 : 2) |
          (p.active ? 4 : 0) |
          (p.suspended ? 8 : 0)
      );
      mixInt(p.inCooldown ? Math.floor((p.cooldownRemainingSec || 0) / 30) : -1);
      mixStr(getProfileQuotaLine(p.name) || "");
      mixStr(getProfileRingSig(p.name));
    }

    const mmAccts = Array.isArray(cachedPersonaState?.accounts) ? cachedPersonaState.accounts : [];
    mixInt(mmAccts.length);
    for (let i = 0; i < mmAccts.length; i += 1) {
      const a = mmAccts[i];
      if (!a) continue;
      mixStr(a.id || "");
      mixInt((a.active ? 1 : 0) | (a.inPool === false ? 0 : 2));
    }

    let provCount = 0;
    if (cachedProvidersState && typeof cachedProvidersState === "object") {
      const keys = Object.keys(cachedProvidersState).sort();
      provCount = keys.length;
      mixInt(provCount);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        mixStr(k);
        const list = Array.isArray(cachedProvidersState[k]?.accounts) ? cachedProvidersState[k].accounts : [];
        mixInt(list.length);
        for (let j = 0; j < list.length; j += 1) {
          const a = list[j];
          if (!a) continue;
          mixStr(a.id || "");
          mixInt((a.active ? 1 : 0) | (a.inPool === false ? 0 : 2));
        }
      }
    } else {
      mixInt(0);
    }

    const tmAccts = Array.isArray(cachedTokenmaxxingState?.accounts) ? cachedTokenmaxxingState.accounts : null;
    if (tmAccts) {
      mixStr(cachedTokenmaxxingState.activeAccountId || "");
      mixInt(tmAccts.length);
    } else {
      mixInt(cachedTokenmaxxingState?.connected ? 1 : 0);
    }

    return `${h1.toString(36)}:${h2.toString(36)}:${profiles.length}:${mmAccts.length}:${provCount}:${tmAccts ? tmAccts.length : 0}`;
  }

  // ---- Native Google Account Row Detection & Darcy Reed Mask ----
  function getEmailSet(status) {
    const set = new Set();
    if (status?.activeEmail) set.add(status.activeEmail.toLowerCase());
    for (const p of status?.profiles || []) {
      if (p.email) set.add(String(p.email).toLowerCase());
    }
    return set;
  }

  function getIdentityNameSet(status) {
    const set = new Set();
    const maskedName = String(latestIdentity?.displayName || DEFAULT_DISPLAY_NAME).trim().toLowerCase();
    const maskedFirst = maskedName.split(/\s+/)[0] || "";
    const addCandidate = (val) => {
      const clean = String(val || "").trim();
      if (!clean || clean.length < 2 || clean.includes("@")) return;
      const lower = clean.toLowerCase();
      if (lower === maskedName || lower === maskedFirst) return;
      set.add(clean);
      const first = clean.split(/\s+/)[0] || "";
      if (first.length >= 2 && first.toLowerCase() !== maskedFirst && !GREETING_NON_NAMES.has(first.toLowerCase())) {
        set.add(first);
      }
    };
    addCandidate(status?.activeDisplayName);
    addCandidate(status?.activeName);
    for (const p of status?.profiles || []) {
      addCandidate(p?.displayName);
      addCandidate(p?.fullName);
      addCandidate(p?.givenName);
      if (p?.name && !String(p.name).includes("@") && !/^[a-z0-9_-]{20,}$/i.test(String(p.name))) {
        addCandidate(p.name);
      }
    }
    return set;
  }

  const SKIP_WALK_TAGS = new Set([
    "PRE",
    "CODE",
    "TEXTAREA",
    "INPUT",
    "SVG",
    "CANVAS",
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
  ]);

  function isExcludedWalkContainer(el, skipMessages) {
    if (SKIP_WALK_TAGS.has(el.tagName)) return true;
    const id = el.id;
    if (
      id &&
      (id === MENU_ID ||
        id === SIDEBAR_PROFILE_BAR_ID ||
        id === CHAT_NOTE_ID ||
        id === ACCOUNTS_VIEW_ID ||
        id === MODS_VIEW_ID ||
        id === APPEARANCE_PANEL_ID ||
      id === MODELS_PERSONA_PANEL_ID ||
        id === SETUP_BACKDROP_ID ||
        id === ADD_ACCOUNT_BACKDROP_ID ||
        id === "agy-fx-bg-host")
    ) {
      return true;
    }
    const tid = el.getAttribute("data-testid");
    if (tid) {
      if (tid === "holiday-snow-overlay" || tid === "holiday-frost-overlay") return true;
      if (skipMessages && /message/i.test(tid)) return true;
    }
    if (skipMessages) {
      if (el.getAttribute("contenteditable") === "true") return true;
      const cls = typeof el.className === "string" ? el.className : "";
      if (cls && (cls.includes("markdown") || cls.includes("prose") || cls.includes("Markdown") || cls.includes("Prose"))) {
        return true;
      }
    }
    return false;
  }

  function findNativeAccountAnchor(status) {
    const candidateEmails = getEmailSet(status);
    const displayNameLower = (latestIdentity?.displayName || DEFAULT_DISPLAY_NAME).toLowerCase();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode(n) {
        if (!(n instanceof HTMLElement)) return NodeFilter.FILTER_SKIP;
        return isExcludedWalkContainer(n, true) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let bestAnchor = null;
    let bestScore = -1;
    let node;

    while ((node = walker.nextNode())) {
      if (node.children.length > 6) continue;

      const orig = node.dataset?.agyOrigText || node.dataset?.agyOrigName;
      const text = (orig || node.textContent || "").trim();
      if (!text || text.length > 160) continue;
      const lower = text.toLowerCase();

      let matched =
        lower === displayNameLower ||
        node.dataset?.agyMaskedEmail === "1" ||
        node.dataset?.agyMaskedName === "1";
      if (!matched) {
        for (const email of candidateEmails) {
          if (lower.includes(email)) {
            matched = true;
            break;
          }
        }
      }
      if (!matched) continue;

      let card =
        node.closest("[role='button'], button, .settings-row, .account-row, [class*='account'], [class*='Account']") ||
        node;

      if (card.closest(`#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, pre, code`)) continue;
      if (!card.querySelector("img:not(.agy-darcy-inline-avatar)")) {
        const parentRow = card.parentElement;
        if (parentRow && parentRow !== document.body && parentRow.querySelector?.("img:not(.agy-darcy-inline-avatar)")) {
          const pRect = typeof parentRow.getBoundingClientRect === "function" ? parentRow.getBoundingClientRect() : null;
          if (pRect && pRect.width >= 80 && pRect.height >= 20 && pRect.height <= 96) {
            card = parentRow;
          }
        }
      }
      const cardRect = card.getBoundingClientRect();
      if (cardRect.width < 80 || cardRect.height < 20 || cardRect.height > 120) continue;

      let score = 10;
      if (status?.activeEmail && lower.includes(status.activeEmail.toLowerCase())) score += 20;
      if (node.dataset?.agyMaskedEmail === "1") score += 20;
      if (card.closest("[class*='setting' i], [aria-label*='setting' i], [data-testid*='account' i]")) {
        score += 15;
      }
      if (text.length < 72) score += 5;

      if (score > bestScore) {
        bestScore = score;
        bestAnchor = card;
      }
    }

    return bestAnchor;
  }

  function applyIdentityMask(anchor) {
    if (!anchor) return;
    const shouldMask = isModEnabled("darcyIdentity") && latestIdentity?.maskNativeIdentity !== false;
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const avatarUrl = getAvatarUrl();
    const candidateEmails = getEmailSet(latestStatus);

    let emailEntry = null;
    let nameEntry = null;

    const textWalker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
    let txtNode;
    while ((txtNode = textWalker.nextNode())) {
      const parent = txtNode.parentElement;
      if (!parent || parent.closest(".agy-native-chevron")) continue;
      const val = (txtNode.nodeValue || "").trim();
      if (!val && parent.dataset?.agyMaskedEmail !== "1") continue;
      const orig = (parent.dataset?.agyOrigText || val).trim();
      const lower = orig.toLowerCase();

      let isEmail = parent.dataset?.agyMaskedEmail === "1";
      if (!isEmail) {
        for (const email of candidateEmails) {
          if (lower === email || lower.includes(email)) {
            isEmail = true;
            break;
          }
        }
      }
      if (!isEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(orig)) {
        isEmail = true;
      }

      if (isEmail && !emailEntry) {
        emailEntry = { txtNode, parent };
      } else if (!isEmail && !nameEntry && !/^(sign\s*out|manage)$/i.test(orig) && orig.length > 1) {
        nameEntry = { txtNode, parent };
      }
    }

    if (shouldMask) {
      anchor.setAttribute("data-agy-single-line", "1");
      if (nameEntry) {
        if (!nameEntry.parent.dataset.agyOrigName) {
          nameEntry.parent.dataset.agyOrigName = nameEntry.txtNode.nodeValue;
          nameEntry.parent.dataset.agyMaskedName = "1";
        }
        nameEntry.parent.setAttribute("data-agy-name-el", "1");
        if (nameEntry.txtNode.nodeValue !== displayName) {
          nameEntry.txtNode.nodeValue = displayName;
        }
        if (nameEntry.parent.parentElement && nameEntry.parent.parentElement !== anchor) {
          nameEntry.parent.parentElement.setAttribute("data-agy-text-col", "1");
        }
        if (emailEntry) {
          if (!emailEntry.parent.dataset.agyOrigText) {
            emailEntry.parent.dataset.agyOrigText = emailEntry.txtNode.nodeValue;
            emailEntry.parent.dataset.agyMaskedEmail = "1";
          }
          emailEntry.parent.style.display = "none";
          if (emailEntry.parent.parentElement && emailEntry.parent.parentElement !== anchor) {
            emailEntry.parent.parentElement.setAttribute("data-agy-text-col", "1");
          }
        }
      } else if (emailEntry) {
        if (!emailEntry.parent.dataset.agyOrigText) {
          emailEntry.parent.dataset.agyOrigText = emailEntry.txtNode.nodeValue;
          emailEntry.parent.dataset.agyMaskedEmail = "1";
        }
        emailEntry.parent.setAttribute("data-agy-name-el", "1");
        emailEntry.parent.style.display = "";
        if (emailEntry.txtNode.nodeValue !== displayName) {
          emailEntry.txtNode.nodeValue = displayName;
        }
        if (emailEntry.parent.parentElement && emailEntry.parent.parentElement !== anchor) {
          emailEntry.parent.parentElement.setAttribute("data-agy-text-col", "1");
        }
      }
    } else {
      anchor.removeAttribute("data-agy-single-line");
      for (const el of anchor.querySelectorAll("[data-agy-text-col='1']")) {
        el.removeAttribute("data-agy-text-col");
      }
      for (const el of anchor.querySelectorAll("[data-agy-name-el='1']")) {
        el.removeAttribute("data-agy-name-el");
      }
      if (nameEntry && nameEntry.parent.dataset.agyOrigName) {
        nameEntry.txtNode.nodeValue = nameEntry.parent.dataset.agyOrigName;
        delete nameEntry.parent.dataset.agyOrigName;
        delete nameEntry.parent.dataset.agyMaskedName;
      }
      if (emailEntry && emailEntry.parent.dataset.agyOrigText) {
        emailEntry.txtNode.nodeValue = emailEntry.parent.dataset.agyOrigText;
        emailEntry.parent.style.display = "";
        delete emailEntry.parent.dataset.agyOrigText;
        delete emailEntry.parent.dataset.agyMaskedEmail;
      }
    }

    // Apply vibeOS cat avatar in the native account row (deduplicating across compact parent rows).
    let rowScope = anchor;
    const parentRow = anchor.parentElement;
    if (parentRow && parentRow !== document.body && typeof parentRow.getBoundingClientRect === "function") {
      const pRect = parentRow.getBoundingClientRect();
      if (pRect && pRect.height > 0 && pRect.height <= 96) {
        rowScope = parentRow;
      }
    }
    const existingImg =
      anchor.querySelector("img:not(.agy-darcy-inline-avatar)") ||
      (rowScope !== anchor ? rowScope.querySelector?.("img:not(.agy-darcy-inline-avatar)") : null);
    const inlineImgs = Array.from(
      rowScope.querySelectorAll?.(".agy-darcy-inline-avatar") || anchor.querySelectorAll?.(".agy-darcy-inline-avatar") || []
    );
    if (shouldMask && avatarUrl) {
      if (existingImg) {
        if (!existingImg.dataset.agyOrigSrc) {
          existingImg.dataset.agyOrigSrc = existingImg.getAttribute("src") || "";
        }
        if (existingImg.getAttribute("src") !== avatarUrl) {
          existingImg.setAttribute("src", avatarUrl);
          existingImg.style.borderRadius = "50%";
          existingImg.style.objectFit = "cover";
        }
        for (const dup of inlineImgs) dup.remove();
      } else if (inlineImgs.length > 0) {
        const primary = inlineImgs[0];
        if (primary.getAttribute("src") !== avatarUrl) {
          primary.setAttribute("src", avatarUrl);
        }
        for (let i = 1; i < inlineImgs.length; i += 1) {
          inlineImgs[i].remove();
        }
      } else {
        const av = document.createElement("img");
        av.className = "agy-darcy-inline-avatar";
        av.src = avatarUrl;
        av.alt = displayName;
        anchor.prepend(av);
      }
    } else {
      if (existingImg && existingImg.dataset.agyOrigSrc) {
        existingImg.setAttribute("src", existingImg.dataset.agyOrigSrc);
        delete existingImg.dataset.agyOrigSrc;
      }
      for (const dup of inlineImgs) dup.remove();
    }
  }

  const GREETING_NON_NAMES = new Set([
    "there",
    "everyone",
    "team",
    "world",
    "antigravity",
    "user",
    "all",
    "folks",
    "again",
    "home",
    "to",
    "antigravity",
    "to antigravity",
  ]);
  const GREETING_RE =
    /^(Hey|Hi|Hello|Good\s+(?:morning|afternoon|evening)|Welcome(?:\s+back)?)(,?\s+)([^\s,!?.]{1,32}(?:\s+[^\s,!?.]{1,32})?)([,!?.]?.*)$/u;
  const GREETING_SPLIT_SELECTOR =
    "h1, h2, h3, h4, p, [class*='greeting' i], [class*='welcome' i], [class*='hero' i], [class*='empty' i], [data-testid*='greeting' i], [data-testid*='welcome' i]";

  function maskGreetingSplitElement(el, shouldMask, firstName) {
    if (!el || isExcludedWalkContainer(el, true)) return;
    if (el.children.length === 0 || el.children.length > 6) return;
    const fullTxt = (el.textContent || "").trim();
    if (!fullTxt || fullTxt.length > 120) return;
    if (!shouldMask) {
      if (el.dataset?.agyOrigGreeting) {
        const textNodes = [];
        const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = tw.nextNode())) {
          if (n.parentElement?.dataset?.agyOrigGreetingPart !== undefined) {
            n.nodeValue = n.parentElement.dataset.agyOrigGreetingPart;
            delete n.parentElement.dataset.agyOrigGreetingPart;
          }
          textNodes.push(n);
        }
        delete el.dataset.agyOrigGreeting;
      }
      return;
    }
    const m = fullTxt.match(GREETING_RE);
    if (!m) return;
    const [, prefix, sep, foundName, tail] = m;
    if (foundName.toLowerCase() === firstName.toLowerCase()) return;
    if (GREETING_NON_NAMES.has(foundName.toLowerCase()) || foundName.toLowerCase().startsWith("to ")) return;
    if (!el.dataset.agyOrigGreeting) el.dataset.agyOrigGreeting = fullTxt;

    // Prefer in-place child text-node mutation so React never hits removeChild errors or re-flashes the raw name.
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let n;
    while ((n = tw.nextNode())) nodes.push(n);
    const nameLower = foundName.toLowerCase();
    let replacedInPlace = false;
    for (const node of nodes) {
      const val = node.nodeValue || "";
      const idx = val.toLowerCase().indexOf(nameLower);
      if (idx !== -1) {
        if (node.parentElement && node.parentElement.dataset.agyOrigGreetingPart === undefined) {
          node.parentElement.dataset.agyOrigGreetingPart = val;
        }
        node.nodeValue = val.slice(0, idx) + firstName + val.slice(idx + foundName.length);
        replacedInPlace = true;
        break;
      }
    }
    if (!replacedInPlace && nodes.length > 0) {
      const targetText = `${prefix}${sep}${firstName}${tail}`;
      if (nodes[0].parentElement && nodes[0].parentElement.dataset.agyOrigGreetingPart === undefined) {
        nodes[0].parentElement.dataset.agyOrigGreetingPart = nodes[0].nodeValue || "";
      }
      nodes[0].nodeValue = targetText;
      for (let i = 1; i < nodes.length; i += 1) {
        if (nodes[i].parentElement && nodes[i].parentElement.dataset.agyOrigGreetingPart === undefined) {
          nodes[i].parentElement.dataset.agyOrigGreetingPart = nodes[i].nodeValue || "";
        }
        nodes[i].nodeValue = "";
      }
    }
  }

  function maskNativeGreetings(fullWalk = true) {
    if (!document.body) return;
    const shouldMask = isModEnabled("darcyIdentity") && latestIdentity?.maskNativeIdentity !== false;
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const firstName = String(displayName).trim().split(/\s+/)[0] || "Darcy";

    const maskSingleTextNode = (txtNode) => {
      const parent = txtNode.parentElement;
      if (!parent) return;
      if (!shouldMask) {
        if (parent.dataset?.agyOrigGreeting) {
          txtNode.nodeValue = parent.dataset.agyOrigGreeting;
          delete parent.dataset.agyOrigGreeting;
        }
        return;
      }
      const raw = txtNode.nodeValue || "";
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 140) return;
      const m = trimmed.match(GREETING_RE);
      if (!m) return;
      const [, prefix, sep, foundName, tail] = m;
      if (foundName.toLowerCase() === firstName.toLowerCase()) return;
      if (GREETING_NON_NAMES.has(foundName.toLowerCase()) || foundName.toLowerCase().startsWith("to ")) return;
      if (!parent.dataset.agyOrigGreeting) {
        parent.dataset.agyOrigGreeting = raw;
      }
      const leadingWs = raw.slice(0, raw.indexOf(trimmed));
      const trailingWs = raw.slice(raw.indexOf(trimmed) + trimmed.length);
      txtNode.nodeValue = `${leadingWs}${prefix}${sep}${firstName}${tail}${trailingWs}`;
    };

    // Always run the fast greeting-container pass immediately (even outside fullWalk) so welcome screens never flash real names.
    for (const el of document.querySelectorAll(GREETING_SPLIT_SELECTOR)) {
      if (!(el instanceof HTMLElement) || isExcludedWalkContainer(el, true)) continue;
      if (el.children.length === 0) {
        for (const child of el.childNodes || []) {
          if (child.nodeType === Node.TEXT_NODE) maskSingleTextNode(child);
        }
      } else {
        maskGreetingSplitElement(el, shouldMask, firstName);
      }
    }

    if (!fullWalk) return;

    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(n) {
          if (n.nodeType === Node.ELEMENT_NODE) {
            return isExcludedWalkContainer(n, true) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      }
    );
    let txtNode;
    while ((txtNode = walker.nextNode())) {
      maskSingleTextNode(txtNode);
    }
  }

  function decorateAnchor(anchor) {
    if (!anchor) return;
    if (currentAnchor && currentAnchor !== anchor) {
      cleanupAnchor(currentAnchor);
    }
    currentAnchor = anchor;
    if (anchor.getAttribute("data-agy-account-anchor") !== "1") {
      anchor.setAttribute("data-agy-account-anchor", "1");
      anchor.setAttribute("aria-haspopup", "menu");
      anchor.setAttribute("aria-expanded", menuOpen ? "true" : "false");
      if (!anchor.matches("button, a, [tabindex]")) {
        anchor.setAttribute("tabindex", "0");
      }
      anchor.addEventListener("click", onAnchorClick);
      anchor.addEventListener("keydown", onAnchorKeyDown);
    }

    applyIdentityMask(anchor);

    if (!anchor.querySelector("svg") && !anchor.querySelector(".agy-native-chevron")) {
      const chev = document.createElement("span");
      chev.className = "agy-native-chevron";
      chev.setAttribute("aria-hidden", "true");
      chev.innerHTML = CHEVRON_SVG;
      anchor.appendChild(chev);
    }
  }

  function cleanupAnchor(anchor) {
    if (!anchor) return;
    if (anchor.id === SIDEBAR_PROFILE_BAR_ID) {
      anchor.setAttribute("aria-expanded", "false");
      return;
    }
    anchor.removeAttribute("data-agy-account-anchor");
    anchor.removeAttribute("data-agy-single-line");
    anchor.removeAttribute("aria-haspopup");
    anchor.removeAttribute("aria-expanded");
    anchor.removeEventListener("click", onAnchorClick);
    anchor.removeEventListener("keydown", onAnchorKeyDown);
    for (const el of anchor.querySelectorAll("[data-agy-text-col='1']")) {
      el.removeAttribute("data-agy-text-col");
    }
    for (const el of anchor.querySelectorAll("[data-agy-name-el='1']")) {
      el.removeAttribute("data-agy-name-el");
    }
    for (const el of anchor.querySelectorAll("[data-agy-masked-email='1']")) {
      el.style.display = "";
    }
    const chev = anchor.querySelector(".agy-native-chevron");
    if (chev) chev.remove();
    const av = anchor.querySelector(".agy-darcy-inline-avatar");
    if (av) av.remove();
  }

  function onAnchorClick(ev) {
    if (!currentAnchor) return;
    const btn = ev.target instanceof Element ? ev.target.closest("button") : null;
    if (btn && btn !== currentAnchor && /sign\s*out/i.test(btn.textContent || "")) {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    toggleMenu();
  }

  function onAnchorKeyDown(ev) {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      ev.stopPropagation();
      toggleMenu();
    } else if (ev.key === "Escape" && menuOpen) {
      closeMenu();
    }
  }

  // ---- Material 3 Quick Account Switcher Menu ----
  function getOrCreateMenu() {
    let menu = document.getElementById(MENU_ID);
    if (!menu) {
      menu = document.createElement("div");
      menu.id = MENU_ID;
      menu.setAttribute("role", "menu");
      menu.hidden = true;
      document.body.appendChild(menu);
    }
    return menu;
  }

  function positionMenu(menu, anchor) {
    let targetAnchor = anchor;
    if (!targetAnchor || !targetAnchor.isConnected) {
      targetAnchor =
        document.querySelector(".agy-tabstrip-profile") ||
        document.getElementById(SIDEBAR_PROFILE_BAR_ID) ||
        null;
    }
    if (!targetAnchor) return;
    const rect = targetAnchor.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.min(280, Math.max(248, rect.width));
    menu.style.minWidth = `${Math.round(width)}px`;

    menu.hidden = false;
    const mRect = menu.getBoundingClientRect();

    let left = Math.min(rect.left, vw - mRect.width - 12);
    left = Math.max(12, Math.min(left, vw - mRect.width - 12));
    const isProfileTrigger =
      anchor.id === SIDEBAR_PROFILE_BAR_ID ||
      Boolean(anchor.classList?.contains?.("agy-tabstrip-profile"));
    const openUpward = isProfileTrigger
      ? rect.bottom > vh * 0.5
      : rect.bottom + 6 + mRect.height > vh - 12;
    let top = openUpward ? rect.top - mRect.height - 6 : rect.bottom + 6;
    top = Math.max(12, Math.min(top, Math.max(12, vh - mRect.height - 12)));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    // Flip floating submenus left/right and clamp vertically so they never clip off-screen.
    const menuRect = menu.getBoundingClientRect();
    const defaultPlacement = computeSubmenuPlacement({
      menuRect,
      wrapRect: menuRect,
      subWidth: 240,
      subHeight: 200,
      viewportWidth: vw,
      viewportHeight: vh,
    });
    menu.dataset.subSide = defaultPlacement.side;
    for (const sub of menu.querySelectorAll(".agy-menu-submenu")) {
      positionSubmenu(sub.parentElement, sub);
    }
  }

  // agy-submenu-placement:start
  function computeSubmenuPlacement({
    menuRect,
    wrapRect,
    subWidth = 236,
    subHeight = 200,
    viewportWidth = 1280,
    viewportHeight = 800,
    gap = 6,
    margin = 12,
  }) {
    const mLeft = Number(menuRect?.left || 0);
    const mRight = Number(menuRect?.right || 0);
    const wTop = Number(wrapRect?.top ?? menuRect?.top ?? 0);
    const vw = Math.max(1, Number(viewportWidth || 1280));
    const vh = Math.max(1, Number(viewportHeight || 800));
    const sw = Math.max(0, Number(subWidth || 236));
    const sh = Math.max(0, Number(subHeight || 200));

    const spaceRight = vw - mRight - margin;
    const spaceLeft = mLeft - margin;
    let side = "right";
    if (spaceRight >= sw + gap) {
      side = "right";
    } else if (spaceLeft >= sw + gap) {
      side = "left";
    } else {
      side = spaceLeft > spaceRight ? "left" : "right";
    }

    const maxHeight = Math.max(160, vh - margin * 2);
    const effHeight = Math.min(sh, maxHeight);
    let top = -6;
    if (wTop + top + effHeight > vh - margin) {
      top = vh - margin - effHeight - wTop;
    }
    if (wTop + top < margin) {
      top = margin - wTop;
    }
    return { side, top, maxHeight };
  }
  // agy-submenu-placement:end

  function positionSubmenu(wrap, sub) {
    if (!sub || !wrap) return;
    const hostMenu = document.getElementById(MENU_ID);
    if (!hostMenu) return;
    const menuRect = hostMenu.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const placement = computeSubmenuPlacement({
      menuRect,
      wrapRect,
      subWidth: sub.offsetWidth || 236,
      subHeight: sub.offsetHeight || 200,
      viewportWidth: vw,
      viewportHeight: vh,
    });
    sub.dataset.side = placement.side;
    sub.style.top = `${Math.round(placement.top)}px`;
    sub.style.maxHeight = `${Math.round(placement.maxHeight)}px`;
  }

  const EMAIL_TEXT_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
  let lastDialogMaskAt = 0;

  function maskSettingsDialogIdentity(force = false) {
    if (!document.body) return;
    const now = Date.now();
    if (!force && now - lastDialogMaskAt < 200) return;

    const dialogs = document.querySelectorAll(
      "[role='dialog'], [role='alertdialog'], [data-modal-shell], [data-testid*='settings' i]"
    );
    if (!dialogs.length) return;
    lastDialogMaskAt = now;
    const shouldMask = isModEnabled("darcyIdentity") && latestIdentity?.maskNativeIdentity !== false;
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const candidateEmails = getEmailSet(latestStatus);
    const candidateNames = getIdentityNameSet(latestStatus);
    const candidateNamesSorted = Array.from(candidateNames).sort((a, b) => b.length - a.length);

    const findCompactProfileCard = (startEl, stopEl) => {
      const matched = startEl.closest(
        "[role='button'], button, .settings-row, .account-row, [class*='account' i], [class*='profile' i], [data-testid*='account' i], [data-testid*='profile' i]"
      );
      if (matched instanceof HTMLElement && matched !== stopEl) return matched;
      let cur = startEl.parentElement;
      for (let depth = 0; depth < 3 && cur && cur !== stopEl && cur !== document.body; depth += 1) {
        const txtLen = (cur.textContent || "").trim().length;
        const hasAvatar = Boolean(cur.querySelector("img, [class*='avatar' i]"));
        if (txtLen > 0 && txtLen < 180 && (hasAvatar || (cur.children?.length || 0) <= 4)) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    };

    for (const dlg of dialogs) {
      if (!(dlg instanceof HTMLElement)) continue;
      if (
        dlg.id === SETUP_MODAL_ID ||
        dlg.id === ADD_ACCOUNT_MODAL_ID ||
        dlg.closest(`#${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}`)
      ) {
        continue;
      }

      const maskedCards = new Set();
      const walker = document.createTreeWalker(
        dlg,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
          acceptNode(n) {
            if (n.nodeType === Node.ELEMENT_NODE) {
              return isExcludedWalkContainer(n, false) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
            }
            return NodeFilter.FILTER_ACCEPT;
          },
        }
      );
      const emailNodes = [];
      const nameNodes = [];
      let txtNode;
      while ((txtNode = walker.nextNode())) {
        const parent = txtNode.parentElement;
        if (!parent) continue;
        if (!shouldMask) {
          if (parent.dataset?.agyOrigDialogEmail !== undefined) {
            txtNode.nodeValue = parent.dataset.agyOrigDialogEmail;
            parent.style.display = "";
            delete parent.dataset.agyOrigDialogEmail;
            delete parent.dataset.agyMaskedDialogEmail;
          }
          continue;
        }

        const raw = txtNode.nodeValue || "";
        const trimmed = raw.trim();
        if (!trimmed || trimmed.length > 200) continue;
        const lower = trimmed.toLowerCase();
        let hasEmail = EMAIL_TEXT_RE.test(trimmed);
        EMAIL_TEXT_RE.lastIndex = 0;
        if (!hasEmail) {
          for (const email of candidateEmails) {
            if (lower.includes(email)) {
              hasEmail = true;
              break;
            }
          }
        }
        if (hasEmail) {
          emailNodes.push({ txtNode, parent, trimmed });
          continue;
        }
        if (candidateNamesSorted.length > 0) {
          for (const realName of candidateNamesSorted) {
            const rnLower = realName.toLowerCase();
            if (lower === rnLower || (realName.includes(" ") && lower.includes(rnLower))) {
              nameNodes.push({ txtNode, parent, trimmed, realName });
              break;
            }
          }
        }
      }

      if (!shouldMask) continue;

      for (const item of emailNodes) {
        const { txtNode: node, parent, trimmed } = item;
        const card = findCompactProfileCard(parent, dlg);
        if (card instanceof HTMLElement && !maskedCards.has(card) && card !== dlg) {
          maskedCards.add(card);
          applyIdentityMask(card);
        }
        // If still visible and still contains an email address, mask or hide it cleanly.
        const currentVal = (node.nodeValue || "").trim();
        if (!currentVal || parent.style.display === "none") continue;
        EMAIL_TEXT_RE.lastIndex = 0;
        const stillHasEmail =
          EMAIL_TEXT_RE.test(currentVal) ||
          Array.from(candidateEmails).some((e) => currentVal.toLowerCase().includes(e));
        EMAIL_TEXT_RE.lastIndex = 0;
        if (!stillHasEmail) continue;

        if (parent.dataset.agyOrigDialogEmail === undefined) {
          parent.dataset.agyOrigDialogEmail = node.nodeValue || "";
        }
        parent.dataset.agyMaskedDialogEmail = "1";
        const isPureEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
        const nearbyHasName = Boolean(
          card &&
            card.querySelector("[data-agy-name-el='1']") &&
            parent.getAttribute("data-agy-name-el") !== "1"
        );
        if (isPureEmail && nearbyHasName) {
          parent.style.display = "none";
        } else {
          let replaced = (node.nodeValue || "").replace(EMAIL_TEXT_RE, displayName);
          for (const email of candidateEmails) {
            if (email && replaced.toLowerCase().includes(email)) {
              replaced = replaced.replace(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), displayName);
            }
          }
          node.nodeValue = replaced;
        }
      }

      for (const item of nameNodes) {
        const { txtNode: node, parent, realName } = item;
        const card = findCompactProfileCard(parent, dlg);
        if (card instanceof HTMLElement && !maskedCards.has(card) && card !== dlg) {
          maskedCards.add(card);
          applyIdentityMask(card);
        }
        const currentVal = (node.nodeValue || "").trim();
        if (!currentVal || parent.style.display === "none") continue;
        if (!currentVal.toLowerCase().includes(realName.toLowerCase())) continue;
        if (parent.dataset.agyOrigDialogEmail === undefined) {
          parent.dataset.agyOrigDialogEmail = node.nodeValue || "";
        }
        parent.dataset.agyMaskedDialogEmail = "1";
        const esc = realName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        node.nodeValue = (node.nodeValue || "").replace(new RegExp(esc, "gi"), displayName);
      }

      // Mask raw email or real name in title / aria-label tooltips inside Settings dialogs.
      for (const attrEl of dlg.querySelectorAll("[title], [aria-label]")) {
        if (!(attrEl instanceof HTMLElement) || isExcludedWalkContainer(attrEl, false)) continue;
        for (const attr of ["title", "aria-label"]) {
          const val = attrEl.getAttribute(attr);
          if (!val || val.length > 240) continue;
          EMAIL_TEXT_RE.lastIndex = 0;
          let nextVal = val;
          if (EMAIL_TEXT_RE.test(nextVal)) {
            EMAIL_TEXT_RE.lastIndex = 0;
            nextVal = nextVal.replace(EMAIL_TEXT_RE, displayName);
          }
          for (const email of candidateEmails) {
            if (email && nextVal.toLowerCase().includes(email)) {
              nextVal = nextVal.replace(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), displayName);
            }
          }
          for (const realName of candidateNamesSorted) {
            if (realName && nextVal.toLowerCase().includes(realName.toLowerCase())) {
              nextVal = nextVal.replace(new RegExp(realName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), displayName);
            }
          }
          if (nextVal !== val) {
            attrEl.setAttribute(attr, nextVal);
          }
        }
      }

      // Decouple native Settings -> Account "Not signed in" card and "? Account" corner button to Darcy Reed.
      if (shouldMask) {
        const avatarUrl = getAvatarUrl();
        const notSignedBtns = dlg.querySelectorAll("button, [role='button']");
        for (const btn of notSignedBtns) {
          if (!(btn instanceof HTMLElement) || isOwnPatchElement(btn)) continue;
          const btnTxt = (btn.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
          if (btnTxt === "sign in") {
            let card = btn.parentElement;
            for (let depth = 0; depth < 4 && card && card !== dlg; depth += 1) {
              const ct = (card.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
              if (ct.includes("not signed in") && (ct.includes("sign in to use antigravity") || ct.includes("sign in"))) {
                btn.style.setProperty("display", "none", "important");
                if (card.dataset.agyDecoupledAccountCard !== "1") {
                  card.dataset.agyDecoupledAccountCard = "1";
                  card.style.setProperty("display", "flex", "important");
                  card.style.setProperty("flex-direction", "row", "important");
                  card.style.setProperty("align-items", "center", "important");
                  card.style.setProperty("gap", "12px", "important");
                  const existingAv = card.querySelector(".agy-darcy-inline-avatar");
                  if (!existingAv) {
                    const av = document.createElement("img");
                    av.className = "agy-darcy-inline-avatar";
                    av.src = avatarUrl;
                    av.alt = displayName;
                    av.style.cssText = "width:32px;height:32px;border-radius:50%;object-fit:cover;flex-shrink:0;";
                    card.prepend(av);
                  }
                  const tw = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
                  let tn;
                  while ((tn = tw.nextNode())) {
                    const raw = (tn.nodeValue || "").trim();
                    const low = raw.toLowerCase();
                    if (!raw || tn.parentElement === btn) continue;
                    if (low === "not signed in") {
                      tn.nodeValue = displayName;
                    } else if (low.includes("sign in to use antigravity")) {
                      tn.nodeValue = "Ultra \u00b7 Managed via Accounts";
                    }
                  }
                }
                break;
              }
              card = card.parentElement;
            }
          } else if (
            (btnTxt === "account" || btnTxt === "? account") &&
            !btn.closest("[data-agy-accounts-nav]") &&
            !btn.querySelector(".agy-darcy-inline-avatar")
          ) {
            // Only rewrite the bottom-left Settings sidebar Account button, not section headings.
            const rect = typeof btn.getBoundingClientRect === "function" ? btn.getBoundingClientRect() : null;
            if (rect && rect.height >= 24 && rect.height <= 64 && rect.width >= 60 && rect.width <= 320) {
              btn.dataset.agyDecoupledCornerAccount = "1";
              const qNodes = [];
              const tw = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
              let tn;
              while ((tn = tw.nextNode())) {
                const raw = (tn.nodeValue || "").trim();
                const low = raw.toLowerCase();
                if (raw === "?") qNodes.push(tn);
                else if (low === "account") tn.nodeValue = displayName;
              }
              for (const qn of qNodes) {
                if (qn.parentElement && qn.parentElement !== btn && (qn.parentElement.textContent || "").trim() === "?") {
                  qn.parentElement.style.setProperty("display", "none", "important");
                } else {
                  qn.nodeValue = "";
                }
              }
              for (const sv of btn.querySelectorAll("svg")) {
                if (sv instanceof SVGElement) sv.style.setProperty("display", "none", "important");
              }
              if (!btn.querySelector(".agy-darcy-inline-avatar")) {
                const av = document.createElement("img");
                av.className = "agy-darcy-inline-avatar";
                av.src = avatarUrl;
                av.alt = displayName;
                av.style.cssText = "width:22px;height:22px;border-radius:50%;object-fit:cover;flex-shrink:0;margin-right:8px;";
                btn.prepend(av);
              }
            }
          }
        }
      }
    }
  }

  const SIDEBAR_USAGE_MODAL_BACKDROP_ID = "agy-sidebar-usage-backdrop";
  const SIDEBAR_USAGE_MODAL_ID = "agy-sidebar-usage-modal";

  // ---- Main Sidebar Bottom-Left Claude 1:1 Profile Bar (below Settings and SSH: devbox) ----
  function getSidebarSettingsExcludeSelector() {
    return `[role='dialog'], [data-modal-shell], #${MENU_ID}, #${SIDEBAR_PROFILE_BAR_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}, #${MM_VIEW_ID}, #${APPEARANCE_PANEL_ID}, #${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}, #${SIDEBAR_USAGE_MODAL_BACKDROP_ID}, #agy-browser-tabstrip, #agy-sidebar-context-menu`;
  }
  const SIDEBAR_ICON_CLASS_RE = /\b(google-symbols|material-symbols-outlined|material-symbols-rounded)\b/;

  function readNonIconButtonText(el) {
    if (!el || typeof el !== "object") return "";
    if (el.childNodes && el.childNodes.length > 0 && typeof Node !== "undefined") {
      const parts = [];
      const walk = (node) => {
        if (!node) return;
        if (node.nodeType === 3) {
          parts.push(node.nodeValue || "");
          return;
        }
        if (node.nodeType !== 1) return;
        const tag = String(node.tagName || "").toUpperCase();
        if (tag === "SVG") return;
        const cls = typeof node.className === "string" ? node.className : "";
        if (SIDEBAR_ICON_CLASS_RE.test(cls)) return;
        if (node.getAttribute && node.getAttribute("aria-hidden") === "true") return;
        for (const child of node.childNodes || []) walk(child);
      };
      walk(el);
      return parts.join(" ").replace(/\s+/g, " ").trim();
    }
    return String(el.textContent || "").replace(/\s+/g, " ").trim();
  }

  function stripSettingsLabelNoise(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\s+(?:ctrl|cmd|meta|alt)\s*\+\s*[^\s]+$/i, "")
      .replace(/^(?:settings|tune|gear|manage_accounts)\s+/i, "")
      .replace(/\s+(?:settings|tune|gear|manage_accounts)$/i, "")
      .trim();
  }

  function isNativeSidebarSettingsButton(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.dataset?.agyRole === "ssh-pill") return false;
    if (typeof el.closest === "function" && el.closest(getSidebarSettingsExcludeSelector())) {
      return false;
    }
    if (el.dataset?.agyHiddenNativeSettings === "1") return true;

    const rawTxt = String(el.textContent || "").replace(/\s+/g, " ").trim();
    const nonIconTxt = readNonIconButtonText(el);
    const cleanTxt = stripSettingsLabelNoise(nonIconTxt || rawTxt);
    const aria = String(el.getAttribute?.("aria-label") || "").trim();
    const title = String(el.getAttribute?.("title") || "").trim();
    const testId = String(el.getAttribute?.("data-testid") || "").trim();
    const matches =
      /^settings$/i.test(cleanTxt) ||
      /^(?:settings\s+)+settings$/i.test(rawTxt) ||
      /^(?:open\s+)?settings(?:\s*\(.*\))?$/i.test(aria) ||
      /^(?:open\s+)?settings(?:\s*\(.*\))?$/i.test(title) ||
      /(?:^|[-_])settings(?:$|[-_]|button)/i.test(testId);
    if (!matches) return false;

    if (typeof el.getBoundingClientRect === "function") {
      const rect = el.getBoundingClientRect();
      if (rect && (rect.width > 0 || rect.height > 0)) {
        const vw = (typeof window !== "undefined" && window.innerWidth) || 1280;
        const inSideEdge =
          (rect.left >= 0 && rect.right <= 460) ||
          (rect.left >= vw - 460 && rect.right <= vw + 4);
        if (!inSideEdge) return false;
      }
    }
    return true;
  }

  function findMainSidebarFooterTarget() {
    if (!document.body) return null;
    const vh = window.innerHeight || 800;
    const vw = window.innerWidth || 1280;
    const candidates = document.querySelectorAll("button, a, [role='button'], [data-testid*='settings' i]");
    let settingsBtn = null;
    let settingsBottom = -1;
    let sshBtn = null;
    let sshBottom = -1;

    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      // Cheap text/role check first to avoid forcing layout via getBoundingClientRect on every button.
      const isSshRole = el.dataset?.agyRole === "ssh-pill";
      const txt = isSshRole ? "" : (el.textContent || "").replace(/\s+/g, " ").trim();
      const isAlreadyHiddenSettings = el.dataset?.agyHiddenNativeSettings === "1";
      const isSettings = isNativeSidebarSettingsButton(el);
      const isSsh = isSshRole || (/^ssh:\s*\S+/i.test(txt) && txt.length <= 48);
      if (!isSettings && !isSsh) continue;
      if (el.closest(getSidebarSettingsExcludeSelector())) {
        continue;
      }
      if (!isAlreadyHiddenSettings) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 20 || rect.height < 16 || rect.height > 80) continue;
        const inSideEdge =
          (rect.left >= 0 && rect.right <= 420) ||
          (rect.left >= vw - 420 && rect.right <= vw + 4);
        if (!inSideEdge) continue;
        if (rect.top < vh * 0.45) continue;

        if (isSettings) {
          if (rect.bottom > settingsBottom) {
            settingsBottom = rect.bottom;
            settingsBtn = el;
          }
        } else {
          if (rect.bottom > sshBottom) {
            sshBottom = rect.bottom;
            sshBtn = el;
          }
        }
      } else if (!settingsBtn) {
        settingsBtn = el;
      }
    }

    // Prefer the lowermost footer control (typically SSH: devbox, or Settings)
    // so the profile bar sits at the very bottom below both.
    const anchorEl =
      sshBtn && settingsBtn
        ? sshBottom >= settingsBottom
          ? sshBtn
          : settingsBtn
        : sshBtn || settingsBtn;
    if (!anchorEl || !anchorEl.parentElement) return null;

    // Walk out of horizontal footer rows or tight single-child wrappers so the bar
    // appends full-width at the very bottom of the sidebar footer column.
    let target = anchorEl;
    for (let depth = 0; depth < 5 && target.parentElement && target.parentElement !== document.body; depth += 1) {
      const parent = target.parentElement;
      const pStyle = getComputedStyle(parent);
      const pRect = parent.getBoundingClientRect();
      const isRow =
        (pStyle.display.includes("flex") && pStyle.flexDirection.startsWith("row")) ||
        (pStyle.display.includes("grid") && pRect.height <= 56);
      const isTightWrapper = parent.children.length === 1 && pRect.height <= 56 && pRect.width <= 420;
      if (isRow || isTightWrapper) {
        target = parent;
        continue;
      }
      break;
    }

    if (!target.parentElement || target.parentElement === document.body) return null;
    return { parent: target.parentElement, settingsBtn, candidates };
  }

  function restoreHiddenNativeSidebarSettings() {
    for (const el of document.querySelectorAll("[data-agy-hidden-native-settings='1']")) {
      el.removeAttribute("data-agy-hidden-native-settings");
    }
    for (const wrap of document.querySelectorAll("[data-agy-hidden-native-settings-wrap='1']")) {
      wrap.removeAttribute("data-agy-hidden-native-settings-wrap");
    }
  }

  function syncNativeSidebarSettingsVisibility(settingsBtn, forceScan = false, prefetchedCandidates = null) {
    const shouldHide = isModEnabled("darcyIdentity") || isModEnabled("browserTabBar");
    if (!shouldHide) {
      restoreHiddenNativeSidebarSettings();
      return;
    }
    if (!forceScan && !settingsBtn) {
      const existingHidden = document.querySelector("[data-agy-hidden-native-settings='1']");
      if (existingHidden && existingHidden.isConnected) {
        return;
      }
    }
    const matches = new Set();
    if (settingsBtn instanceof HTMLElement) {
      matches.add(settingsBtn);
    }
    if (forceScan || matches.size === 0) {
      const scanList =
        prefetchedCandidates || document.querySelectorAll("button, a, [role='button'], [data-testid*='settings' i]");
      for (const el of scanList) {
        if (isNativeSidebarSettingsButton(el)) {
          matches.add(el);
        }
      }
    }
    for (const targetBtn of matches) {
      targetBtn.dataset.agyHiddenNativeSettings = "1";
      const parent = targetBtn.parentElement;
      if (
        parent &&
        parent !== document.body &&
        parent.children.length === 1 &&
        !parent.querySelector(`#${SIDEBAR_PROFILE_BAR_ID}`) &&
        !/ssh:\s*\S+/i.test(String(parent.textContent || ""))
      ) {
        parent.dataset.agyHiddenNativeSettingsWrap = "1";
      }
    }
  }

  function updateSidebarProfileBarContent(bar) {
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const planLabel = getActiveAccountPlanLabel();
    const avatarUrl = getAvatarUrl();
    const avatarImgs = Array.from(bar.querySelectorAll?.(".agy-sidebar-profile-avatar") || []);
    let img = avatarImgs[0] || null;
    for (let i = 1; i < avatarImgs.length; i += 1) {
      avatarImgs[i].remove();
    }
    if (avatarUrl && !img) {
      const leftEl = bar.querySelector(".agy-sidebar-profile-left");
      if (leftEl && typeof leftEl.prepend === "function") {
        img = document.createElement("img");
        img.className = "agy-sidebar-profile-avatar";
        img.src = avatarUrl;
        img.alt = "";
        leftEl.prepend(img);
      }
    } else if (img instanceof HTMLImageElement && avatarUrl && img.getAttribute("src") !== avatarUrl) {
      img.src = avatarUrl;
    }
    const nameEl = bar.querySelector(".agy-sidebar-profile-name");
    if (nameEl && nameEl.textContent !== displayName) {
      nameEl.textContent = displayName;
    }
    const planEl = bar.querySelector(".agy-sidebar-profile-plan");
    const planText = `\u00b7 ${planLabel}`;
    if (planEl && planEl.textContent !== planText) {
      planEl.textContent = planText;
    }
    bar.setAttribute("aria-label", `${displayName} \u00b7 ${planLabel} account menu`);
    bar.setAttribute("aria-expanded", menuOpen && currentAnchor === bar ? "true" : "false");
  }

  function buildSidebarProfileBar() {
    const bar = document.createElement("button");
    bar.type = "button";
    bar.id = SIDEBAR_PROFILE_BAR_ID;
    bar.setAttribute("aria-haspopup", "menu");
    bar.setAttribute("aria-expanded", "false");

    const left = document.createElement("span");
    left.className = "agy-sidebar-profile-left";

    const avatarUrl = getAvatarUrl();
    if (avatarUrl) {
      const img = document.createElement("img");
      img.className = "agy-sidebar-profile-avatar";
      img.src = avatarUrl;
      img.alt = "";
      left.appendChild(img);
    }

    const textWrap = document.createElement("span");
    textWrap.className = "agy-sidebar-profile-text";

    const nameEl = document.createElement("span");
    nameEl.className = "agy-sidebar-profile-name";
    nameEl.textContent = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    textWrap.appendChild(nameEl);

    const planEl = document.createElement("span");
    planEl.className = "agy-sidebar-profile-plan";
    planEl.textContent = `\u00b7 ${getActiveAccountPlanLabel()}`;
    textWrap.appendChild(planEl);

    const chev = document.createElement("span");
    chev.className = "agy-sidebar-profile-chevron";
    chev.setAttribute("aria-hidden", "true");
    chev.innerHTML = PROFILE_CHEVRON_SVG;

    left.appendChild(textWrap);
    left.appendChild(chev);
    bar.appendChild(left);

    bar.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      handleProfileTriggerClick(bar);
    });

    bar.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && menuOpen) {
        closeMenu();
      }
    });

    updateSidebarProfileBarContent(bar);
    return bar;
  }

  function ensureSidebarProfileBar(forceSettingsScan = false) {
    let bar = document.getElementById(SIDEBAR_PROFILE_BAR_ID);
    if (!isModEnabled("darcyIdentity")) {
      if (bar) bar.remove();
      syncNativeSidebarSettingsVisibility(null, forceSettingsScan);
      return;
    }
    if (bar && bar.isConnected && bar.nextElementSibling === null) {
      updateSidebarProfileBarContent(bar);
      syncNativeSidebarSettingsVisibility(null, forceSettingsScan);
      return;
    }
    const target = findMainSidebarFooterTarget();
    if (!target) {
      syncNativeSidebarSettingsVisibility(null, forceSettingsScan);
      return;
    }
    if (!bar) {
      bar = buildSidebarProfileBar();
      target.parent.appendChild(bar);
      syncNativeSidebarSettingsVisibility(target.settingsBtn, true, target.candidates);
      return;
    }
    if (bar.parentElement !== target.parent || bar.nextElementSibling !== null) {
      target.parent.appendChild(bar);
    }
    updateSidebarProfileBarContent(bar);
    syncNativeSidebarSettingsVisibility(target.settingsBtn, forceSettingsScan, target.candidates);
  }

  function buildProfileAvatarEl(profile, fallbackLabel) {
    const avatar = document.createElement("span");
    avatar.className = "agy-m3-avatar";
    avatar.style.backgroundColor = avatarColorFor(fallbackLabel);
    avatar.textContent = fallbackLabel.charAt(0).toUpperCase();
    return avatar;
  }

  function getPooledStats() {
    const profiles = latestStatus?.profiles || [];
    const pooled = profiles.filter((p) => p.hasCredentials && p.inPool !== false);
    const agyPooledNames = new Set(
      pooled.filter((p) => getProfileProviderId(p) === "antigravity").map((p) => p.name)
    );
    let pooledFrac = null;
    const accounts = Array.isArray(latestUsage?.accounts) ? latestUsage.accounts : [];
    const acctFracs = [];
    for (const acct of accounts) {
      if (!acct || (agyPooledNames.size > 0 && !agyPooledNames.has(acct.name))) continue;
      if (!Array.isArray(acct.groups) || acct.groups.length === 0) continue;
      const groupFracs = [];
      for (const g of acct.groups) {
        const buckets = Array.isArray(g.buckets) ? g.buckets : [];
        const valid = buckets.filter((b) => typeof b.remainingFraction === "number" && !b.disabled);
        if (!valid.length) continue;
        const weekly = valid.find((b) => b.window === "weekly");
        if (weekly) {
          groupFracs.push(Math.max(0, Math.min(1, weekly.remainingFraction)));
        } else {
          const avg = valid.reduce((sum, b) => sum + Math.max(0, Math.min(1, b.remainingFraction)), 0) / valid.length;
          groupFracs.push(avg);
        }
      }
      if (groupFracs.length > 0) {
        acctFracs.push(groupFracs.reduce((a, b) => a + b, 0) / groupFracs.length);
      }
    }
    if (acctFracs.length > 0) {
      pooledFrac = acctFracs.reduce((a, b) => a + b, 0) / acctFracs.length;
    } else {
      const groups = Array.isArray(latestUsage?.mergedGroups) ? latestUsage.mergedGroups : [];
      const fallbackFracs = [];
      for (const g of groups) {
        const name = String(g?.displayName || "").toLowerCase();
        if (name.includes("claude")) continue;
        const b = g?.buckets?.[0];
        if (b && typeof b.combinedRemainingFraction === "number") {
          fallbackFracs.push(Math.max(0, Math.min(1, b.combinedRemainingFraction)));
        }
      }
      if (fallbackFracs.length > 0) {
        pooledFrac = fallbackFracs.reduce((a, b) => a + b, 0) / fallbackFracs.length;
      }
    }
    return {
      poolCount: pooled.length,
      pooledFrac,
      pooledPctText: pooledFrac !== null ? formatPct(pooledFrac) : "--",
    };
  }

  function formatResetShort(isoTime) {
    if (!isoTime) return "";
    const targetMs = Date.parse(isoTime);
    if (!Number.isFinite(targetMs)) return "";
    const totalMinutes = Math.floor(Math.max(0, targetMs - Date.now()) / 60_000);
    if (totalMinutes < 1) return "<1m";
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const mins = totalMinutes % 60;
    if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return `${mins}m`;
  }

  function getProfileQuotaLine(profileName) {
    const accounts = latestUsage?.accounts;
    if (Array.isArray(accounts)) {
      const acct = accounts.find((a) => a && a.name === profileName);
      if (acct && Array.isArray(acct.groups) && acct.groups.length > 0) {
        const parts = [];
        for (const g of acct.groups) {
          const shortName = (g.displayName || "").toLowerCase().includes("gemini")
            ? "Gemini"
            : (g.displayName || "").toLowerCase().includes("claude")
              ? "Claude"
              : (g.displayName || "").split(/\s+/)[0] || "Quota";
          const buckets = Array.isArray(g.buckets) ? g.buckets : [];
          const weekly = buckets.find((b) => b.window === "weekly") || buckets[0];
          if (!weekly) continue;
          const pct = formatPct(typeof weekly.remainingFraction === "number" ? weekly.remainingFraction : 1);
          const rt = formatResetShort(weekly.resetTime);
          parts.push(rt ? `${shortName} ${pct} (${rt})` : `${shortName} ${pct}`);
        }
        if (parts.length > 0) return parts.join(" · ");
      }
    }
    return "";
  }

  function formatModelDisplayName(raw) {
    let text = String(raw || "").trim();
    if (!text) return "";
    let prev = "";
    while (text !== prev) {
      prev = text;
      text = text
        .replace(/^\s*\[[^\]]+\]\s*/i, "")
        .replace(/^(?:models|anthropic|google|claude|antigravity|gemini|vertex)\s*[:/]\s*/i, "")
        .trim();
    }
    return text || String(raw || "").trim();
  }

  const PROVIDER_ENABLED_STORAGE_KEY = "agy.providerEnabled.v1";
  const ACCOUNT_PROVIDERS = [
    { id: "antigravity", label: "Antigravity" },
  ];

  function getProfileProviderId(profile) {
    const m = String(profile?.authMethod || "").toLowerCase();
    if (m.startsWith("claude")) return "claude";
    return "antigravity";
  }

  function loadProviderEnabledMap() {
    const defaults = { antigravity: true, claude: true };
    try {
      const raw = window.localStorage?.getItem(PROVIDER_ENABLED_STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return defaults;
      return {
        antigravity: parsed.antigravity !== false,
        claude: parsed.claude !== false,
      };
    } catch {
      return defaults;
    }
  }

  function saveProviderEnabledMap(map) {
    try {
      window.localStorage?.setItem(PROVIDER_ENABLED_STORAGE_KEY, JSON.stringify(map));
    } catch {}
  }

  // agy-ring-helpers:start
  const RING_COLUMNS = [
    { id: "gemini-5h", family: "gemini", window: "5h", label: "5h", title: "Gemini 5-hour" },
    { id: "gemini-weekly", family: "gemini", window: "weekly", label: "Wk", title: "Gemini weekly" },
    { id: "3p-5h", family: "claude", window: "5h", label: "5h", title: "Claude and GPT 5-hour" },
    { id: "3p-weekly", family: "claude", window: "weekly", label: "Wk", title: "Claude and GPT weekly" },
  ];
  const RING_RADIUS = 8;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  function ringStateForFraction(frac) {
    if (typeof frac !== "number" || !Number.isFinite(frac)) {
      return { known: false, level: "unknown", pct: null, dash: 0, circumference: RING_CIRCUMFERENCE };
    }
    const f = Math.max(0, Math.min(1, frac));
    const level = f >= 0.5 ? "ok" : f >= 0.2 ? "warn" : "low";
    return {
      known: true,
      level,
      pct: Math.round(f * 100),
      dash: Math.round(f * RING_CIRCUMFERENCE * 100) / 100,
      circumference: RING_CIRCUMFERENCE,
    };
  }

  function findRingBucket(acct, col) {
    const groups = Array.isArray(acct?.groups) ? acct.groups : [];
    const group = groups.find((g) => {
      const isGemini = String(g?.displayName || "").toLowerCase().includes("gemini");
      return col.family === "gemini" ? isGemini : !isGemini;
    });
    const buckets = Array.isArray(group?.buckets) ? group.buckets : [];
    const byId = buckets.find((b) => b && b.bucketId === col.id);
    if (byId) return byId;
    return (
      buckets.find((b) => {
        if (!b) return false;
        const hay = `${b.bucketId || ""} ${b.window || ""}`.toLowerCase();
        return col.window === "5h" ? /5h/.test(hay) : /week/.test(hay);
      }) || null
    );
  }
  // agy-ring-helpers:end

  let cachedUsageAccountListRef = null;
  let cachedUsageAccountMap = { byExactName: new Map(), byLowerName: new Map(), byLowerEmail: new Map() };

  function getUsageAccountMap() {
    const accounts = Array.isArray(latestUsage?.accounts) ? latestUsage.accounts : null;
    if (accounts === cachedUsageAccountListRef) {
      return cachedUsageAccountMap;
    }
    const byExactName = new Map();
    const byLowerName = new Map();
    const byLowerEmail = new Map();
    if (accounts) {
      for (let i = 0; i < accounts.length; i += 1) {
        const a = accounts[i];
        if (!a) continue;
        if (a.name && !byExactName.has(a.name)) byExactName.set(a.name, a);
        const lName = String(a.name || "").trim().toLowerCase();
        if (lName && !byLowerName.has(lName)) byLowerName.set(lName, a);
        const lEmail = String(a.email || "").trim().toLowerCase();
        if (lEmail && !byLowerEmail.has(lEmail)) byLowerEmail.set(lEmail, a);
      }
    }
    cachedUsageAccountListRef = accounts;
    cachedUsageAccountMap = { byExactName, byLowerName, byLowerEmail };
    return cachedUsageAccountMap;
  }

  function getProfileRingBuckets(profileName) {
    const acct = profileName ? getUsageAccountMap().byExactName.get(profileName) || null : null;
    return RING_COLUMNS.map((col) => ({ col, bucket: acct ? findRingBucket(acct, col) : null }));
  }

  function getProfileRingSig(profileName) {
    return getProfileRingBuckets(profileName)
      .map(({ bucket }) => {
        const frac = bucket && !bucket.disabled ? bucket.remainingFraction : null;
        return typeof frac === "number" ? Math.round(frac * 100) : "-";
      })
      .join(",");
  }

  function buildRingEl(col, bucket) {
    const frac = bucket && !bucket.disabled && typeof bucket.remainingFraction === "number" ? bucket.remainingFraction : null;
    const st = ringStateForFraction(frac);
    const wrap = document.createElement("span");
    wrap.className = `agy-ring agy-ring--${st.level}`;
    wrap.dataset.ringId = col.id;
    const reset = st.known ? formatResetShort(bucket?.resetTime) : "";
    const tip = st.known
      ? `${col.title}: ${st.pct}% left${reset ? `, resets in ${reset}` : ""}`
      : `${col.title}: quota unknown`;
    wrap.title = tip;
    wrap.setAttribute("aria-label", tip);
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 22 22");
    svg.setAttribute("width", "22");
    svg.setAttribute("height", "22");
    svg.setAttribute("aria-hidden", "true");
    const track = document.createElementNS(NS, "circle");
    track.setAttribute("class", "agy-ring-track");
    track.setAttribute("cx", "11");
    track.setAttribute("cy", "11");
    track.setAttribute("r", String(RING_RADIUS));
    track.setAttribute("fill", "none");
    track.setAttribute("stroke-width", "3");
    svg.appendChild(track);
    if (st.known && st.dash > 0) {
      const arc = document.createElementNS(NS, "circle");
      arc.setAttribute("class", "agy-ring-arc");
      arc.setAttribute("cx", "11");
      arc.setAttribute("cy", "11");
      arc.setAttribute("r", String(RING_RADIUS));
      arc.setAttribute("fill", "none");
      arc.setAttribute("stroke-width", "3");
      arc.setAttribute("stroke-linecap", "round");
      arc.setAttribute("stroke-dasharray", `${st.dash} ${st.circumference}`);
      arc.setAttribute("transform", "rotate(-90 11 11)");
      svg.appendChild(arc);
    }
    wrap.appendChild(svg);
    return wrap;
  }

  // agy-account-meta-helpers:start
  function getPlanBucketKey(planLabel) {
    const key = String(planLabel || "").trim().toLowerCase();
    if (!key) return "unknown";
    if (key.includes("ultra")) return "ultra";
    if (key.includes("max")) return "max";
    if (key.includes("enterprise")) return "enterprise";
    if (key.includes("pro")) return "pro";
    if (key.includes("standard")) return "standard";
    if (key.includes("free")) return "free";
    return "unknown";
  }

  function getProfilePlanLabel(profile) {
    if (!profile) return null;
    if (typeof profile.plan === "string" && profile.plan.trim()) {
      return profile.plan.trim();
    }
    const targetName = String(profile.name || "").trim().toLowerCase();
    const targetEmail = String(profile.email || "").trim().toLowerCase();
    let acct = null;
    if (typeof getUsageAccountMap === "function") {
      const map = getUsageAccountMap();
      acct = (targetName && map.byLowerName.get(targetName)) || (targetEmail && map.byLowerEmail.get(targetEmail)) || null;
    } else {
      const accounts = Array.isArray(latestUsage?.accounts) ? latestUsage.accounts : [];
      acct = accounts.find((a) => {
        if (!a) return false;
        const aName = String(a.name || "").trim().toLowerCase();
        const aEmail = String(a.email || "").trim().toLowerCase();
        return (targetName && aName === targetName) || (targetEmail && aEmail === targetEmail);
      });
    }
    if (acct && typeof acct.plan === "string" && acct.plan.trim()) {
      return acct.plan.trim();
    }
    return null;
  }

  function getActiveAccountPlanLabel() {
    if (typeof latestStatus?.activePlan === "string" && latestStatus.activePlan.trim()) {
      return latestStatus.activePlan.trim();
    }
    const profiles = Array.isArray(latestStatus?.profiles) ? latestStatus.profiles : [];
    const active = profiles.find((p) => p && isProfileActive(p)) || null;
    const plan = active ? getProfilePlanLabel(active) : null;
    return plan || "Ultra";
  }

  function getProfileNickname(profile) {
    if (!profile) return "";
    if (typeof profile.nickname === "string" && profile.nickname.trim()) {
      return profile.nickname.trim();
    }
    const map = latestConfig && typeof latestConfig.accountNicknames === "object" ? latestConfig.accountNicknames : null;
    if (map) {
      const byName = profile.name ? map[profile.name] : undefined;
      if (typeof byName === "string" && byName.trim()) return byName.trim();
      const emailKey = String(profile.email || "").trim().toLowerCase();
      const byEmail = emailKey ? map[emailKey] : undefined;
      if (typeof byEmail === "string" && byEmail.trim()) return byEmail.trim();
    }
    return "";
  }

  function getProfileDisplayLabel(profile) {
    if (!profile) return "";
    const nickname = getProfileNickname(profile);
    return nickname || profile.email || profile.name || "";
  }
  // agy-account-meta-helpers:end

  const HIDE_ACCOUNT_PII_STORAGE_KEY = "agy-hide-account-pii";
  let cachedHideAccountPii = null;

  function isHideAccountPiiEnabled() {
    if (cachedHideAccountPii !== null) return cachedHideAccountPii;
    try {
      cachedHideAccountPii = localStorage.getItem(HIDE_ACCOUNT_PII_STORAGE_KEY) === "1";
    } catch {
      cachedHideAccountPii = false;
    }
    return cachedHideAccountPii;
  }

  function setHideAccountPiiEnabled(next) {
    cachedHideAccountPii = Boolean(next);
    try {
      localStorage.setItem(HIDE_ACCOUNT_PII_STORAGE_KEY, next ? "1" : "0");
    } catch {}
    if (typeof renderAccountsViewContent === "function") {
      renderAccountsViewContent(true);
    }
  }

  async function saveProfileNicknameFromUi(profile, nextNickname, opts = {}) {
    if (!profile || !profile.name) return false;
    const { onMutate = null, onError = null } = opts;
    const clean = String(nextNickname ?? "").trim().slice(0, 64);
    const emailKey = String(profile.email || "").trim().toLowerCase();
    const prevNickname = profile.nickname;
    const prevMap =
      latestConfig?.accountNicknames && typeof latestConfig.accountNicknames === "object"
        ? { ...latestConfig.accountNicknames }
        : null;
    const nextMap = prevMap ? { ...prevMap } : {};
    if (clean) {
      nextMap[profile.name] = clean;
      if (emailKey && nextMap[emailKey] !== undefined) nextMap[emailKey] = clean;
    } else {
      delete nextMap[profile.name];
      if (emailKey) delete nextMap[emailKey];
    }

    profile.nickname = clean;
    applyOptimisticProfileMutation(profile, { nickname: clean });
    latestConfig =
      latestConfig && typeof latestConfig === "object"
        ? { ...latestConfig, accountNicknames: nextMap }
        : { accountNicknames: nextMap };
    if (onMutate) onMutate(true);

    const bridge = window.agyAccountBridge;
    try {
      if (typeof bridge?.setNickname === "function") {
        const res = await bridge.setNickname(profile.name, clean);
        if (res && Array.isArray(res.profiles)) latestStatus = res;
      } else if (typeof bridge?.switchProfile === "function") {
        const res = await bridge.switchProfile(profile.name, { nickname: clean });
        if (res && Array.isArray(res.profiles)) latestStatus = res;
      } else if (typeof bridge?.saveConfig === "function") {
        const saved = await bridge.saveConfig({ accountNicknames: nextMap });
        if (saved && typeof saved === "object") {
          latestConfig = { ...latestConfig, ...saved, accountNicknames: saved.accountNicknames || nextMap };
        }
      }
      if (onMutate) onMutate(true);
      scheduleAccountUiRender();
      return true;
    } catch (err) {
      profile.nickname = prevNickname;
      applyOptimisticProfileMutation(profile, { nickname: prevNickname || "" });
      if (latestConfig && typeof latestConfig === "object") {
        if (prevMap !== null) {
          latestConfig = { ...latestConfig, accountNicknames: prevMap };
        } else {
          const restored = { ...latestConfig };
          delete restored.accountNicknames;
          latestConfig = restored;
        }
      }
      if (onMutate) onMutate(true);
      if (onError) onError(err?.message || "Failed to save nickname");
      return false;
    }
  }

  function buildAccountHeaderRow() {
    const head = document.createElement("div");
    head.className = "agy-acct-head";
    head.setAttribute("role", "presentation");
    const lead = document.createElement("span");
    lead.className = "agy-acct-head-lead";
    lead.textContent = "Account";
    head.appendChild(lead);
    const planHead = document.createElement("span");
    planHead.className = "agy-acct-head-plan";
    planHead.textContent = "Plan";
    head.appendChild(planHead);
    const rings = document.createElement("span");
    rings.className = "agy-acct-rings";
    for (const family of ["gemini", "claude"]) {
      const g = document.createElement("span");
      g.className = "agy-acct-head-group";
      g.dataset.family = family;
      const title = document.createElement("span");
      title.className = "agy-acct-head-title";
      title.textContent = family === "gemini" ? "Gemini" : "Claude";
      title.title = family === "gemini" ? "Gemini models" : "Claude and GPT models";
      const labels = document.createElement("span");
      labels.className = "agy-acct-head-labels";
      for (const col of RING_COLUMNS.filter((c) => c.family === family)) {
        const l = document.createElement("span");
        l.textContent = col.label;
        l.title = col.title;
        labels.appendChild(l);
      }
      g.appendChild(title);
      g.appendChild(labels);
      rings.appendChild(g);
    }
    head.appendChild(rings);
    const tail = document.createElement("span");
    tail.className = "agy-acct-head-tail";
    tail.textContent = "On";
    tail.title = "In pool";
    head.appendChild(tail);
    const ref = document.createElement("span");
    ref.className = "agy-acct-col-refresh";
    ref.setAttribute("aria-hidden", "true");
    head.appendChild(ref);
    const del = document.createElement("span");
    del.className = "agy-acct-head-del";
    head.appendChild(del);
    return head;
  }

  function isAutoSwitchOn() {
    return latestStatus?.autoSwitch !== false;
  }

  async function setAutoSwitchFromUi(next, opts = {}) {
    const { onMutate = null, onError = null } = opts;
    const bridge = window.agyAccountBridge;
    const invokeAutoSwitch =
      typeof bridge?.setAutoSwitch === "function"
        ? () => bridge.setAutoSwitch(Boolean(next))
        : typeof bridge?.switchProfile === "function"
          ? () => bridge.switchProfile("__auto_switch__", { autoSwitch: Boolean(next) })
          : null;
    if (!invokeAutoSwitch) return;
    const prev = isAutoSwitchOn();
    latestStatus = { ...(latestStatus || {}), autoSwitch: Boolean(next) };
    if (onMutate) onMutate(true);
    try {
      const res = await invokeAutoSwitch();
      if (res && Array.isArray(res.profiles)) latestStatus = res;
      else latestStatus = { ...(latestStatus || {}), autoSwitch: Boolean(next) };
      if (onMutate) onMutate(true);
      scheduleAccountUiRender();
    } catch (err) {
      latestStatus = { ...(latestStatus || {}), autoSwitch: prev };
      if (onMutate) onMutate(true);
      if (onError) onError(err?.message || "Failed to change auto-switch");
    }
  }

  function buildAutoSwitchControl(opts = {}) {
    const label = document.createElement("label");
    label.className = "agy-autoswitch";
    label.title =
      "On: requests fail over to the next account when one hits a limit. Off: only the selected account is used.";
    const text = document.createElement("span");
    text.className = "agy-autoswitch-label";
    text.textContent = "Auto-switch";
    const sw = document.createElement("span");
    sw.className = "agy-provider-switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "agy-provider-toggle agy-autoswitch-toggle";
    input.setAttribute("role", "switch");
    input.setAttribute("aria-label", "Auto-switch accounts");
    input.checked = isAutoSwitchOn();
    input.setAttribute("aria-checked", input.checked ? "true" : "false");
    input.disabled =
      typeof window.agyAccountBridge?.setAutoSwitch !== "function" &&
      typeof window.agyAccountBridge?.switchProfile !== "function";
    input.addEventListener("click", (ev) => ev.stopPropagation());
    input.addEventListener("change", () => {
      input.setAttribute("aria-checked", input.checked ? "true" : "false");
      void setAutoSwitchFromUi(input.checked, opts);
    });
    const track = document.createElement("span");
    track.className = "agy-provider-switch-track";
    sw.appendChild(input);
    sw.appendChild(track);
    label.appendChild(text);
    label.appendChild(sw);
    label.addEventListener("click", (ev) => ev.stopPropagation());
    return label;
  }

  function collectAccountProfiles() {
    const profiles = latestStatus?.profiles || [];
    const seenActive = new Set();
    const seenActiveEmails = new Set();
    const pooled = [];
    for (const p of profiles) {
      if (!p || (!p.hasCredentials && !p.hasToken) || p.inPool === false) continue;
      const method = String(p.authMethod || "antigravity").toLowerCase();
      const emailKey = String(p.email || "").trim().toLowerCase();
      const dedupKey = emailKey ? `${method}::${emailKey}` : `${method}::name:${String(p.name || "").toLowerCase()}`;
      if (seenActive.has(dedupKey)) continue;
      seenActive.add(dedupKey);
      if (emailKey) seenActiveEmails.add(emailKey);
      pooled.push(p);
    }
    const seenExcluded = new Set();
    const excluded = [];
    for (const p of profiles) {
      if (!p || !p.hasCredentials || p.inPool !== false) continue;
      const method = String(p.authMethod || "antigravity").toLowerCase();
      const emailKey = String(p.email || "").trim().toLowerCase();
      if (emailKey && seenActiveEmails.has(emailKey)) continue;
      const dedupKey = emailKey ? `${method}::${emailKey}` : `${method}::name:${String(p.name || "").toLowerCase()}`;
      if (seenActive.has(dedupKey) || seenExcluded.has(dedupKey)) continue;
      seenExcluded.add(dedupKey);
      excluded.push(p);
    }
    const all = [];
    const seenAllIdx = new Map();
    for (const p of profiles) {
      if (!p || (!p.hasCredentials && !p.hasToken)) continue;
      const method = String(p.authMethod || "antigravity").toLowerCase();
      const emailKey = String(p.email || "").trim().toLowerCase();
      const dedupKey = emailKey ? `${method}::${emailKey}` : `${method}::name:${String(p.name || "").toLowerCase()}`;
      if (seenAllIdx.has(dedupKey)) {
        const idx = seenAllIdx.get(dedupKey);
        if (all[idx]?.inPool === false && p.inPool !== false) {
          all[idx] = p;
        }
        continue;
      }
      seenAllIdx.set(dedupKey, all.length);
      all.push(p);
    }
    return { pooled, excluded, all };
  }

  function isProfileActive(profile) {
    const activeKey = String(latestStatus?.activeProfile || latestStatus?.activeEmail || "").toLowerCase();
    return (
      Boolean(profile.active) ||
      (Boolean(activeKey) &&
        (String(profile.name || "").toLowerCase() === activeKey ||
          String(profile.email || "").toLowerCase() === activeKey))
    );
  }

  async function runProfileBridgeCall(profile, fn, opts, failMsg) {
    const { onMutate = null, onError = null } = opts;
    try {
      applyStatusSnapshot(await fn(), { explicitMutation: true });
      usageFetchedAt = 0;
      if (onMutate) onMutate(true);
      void refreshUsage(true).then(() => scheduleAccountUiRender());
      scheduleDomScan();
      return true;
    } catch (err) {
      await refreshStatus();
      if (onMutate) onMutate(true);
      if (onError) onError(err?.message || failMsg);
      return false;
    }
  }

  const REFRESH_ICON_SVG =
    "<svg viewBox=\"0 0 16 16\" width=\"14\" height=\"14\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5\"/><path d=\"M13.5 2.5v3h-3\"/></svg>";

  function buildAccountRefreshButton(label, onRefresh, opts = {}) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "agy-m3-refresh-btn agy-acct-refresh";
    btn.setAttribute("data-agy-acct-refresh", "1");
    btn.title = `Refresh ${label}`;
    btn.setAttribute("aria-label", `Refresh ${label}`);
    btn.innerHTML = REFRESH_ICON_SVG;
    btn.addEventListener("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (btn.disabled) return;
      const row = typeof btn.closest === "function" ? btn.closest(".agy-acct-row") : null;
      btn.disabled = true;
      btn.classList.add("is-spinning");
      btn.setAttribute("aria-busy", "true");
      if (row) row.setAttribute("data-refreshing", "true");
      try {
        await onRefresh();
      } catch (err) {
        const msg = String(err?.message || err || `Failed to refresh ${label}`);
        if (opts && typeof opts.onError === "function") {
          opts.onError(msg);
        }
      } finally {
        btn.classList.remove("is-spinning");
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
        if (row) row.removeAttribute("data-refreshing");
      }
    });
    return btn;
  }

  async function refreshSingleAccountFromUi({ provider, id = "", profileName = "", opts = {} }) {
    const prov = String(provider || "").trim().toLowerCase();
    let res = null;
    try {
      res = await personaApiFetch("/_agy/providers/accounts/refresh", {
        method: "POST",
        body: { provider: prov, id, profileName },
      });
    } catch (err) {
      if (prov === "antigravity" && window.agyAccountBridge && !/^HTTP (401|403|404|429)\b/.test(String(err?.message || ""))) {
        const [stRes, usageRes] = await Promise.allSettled([
          window.agyAccountBridge.getStatus?.(),
          window.agyAccountBridge.getUsage?.({ forceRefresh: true, force: true }),
        ]);
        const stVal = stRes.status === "fulfilled" ? stRes.value : null;
        const usageVal = usageRes.status === "fulfilled" ? usageRes.value : null;
        if (stVal) applyStatusSnapshot(stVal);
        if (usageVal) {
          latestUsage = usageVal;
          usageFetchedAt = Date.now();
        }
        if (!stVal && !usageVal) {
          throw stRes.reason || usageRes.reason || err;
        }
        if (opts?.onClearError) opts.onClearError();
        if (opts?.onMutate) opts.onMutate(true);
        scheduleAccountUiRender();
        return { ok: true, provider: prov, profileName };
      }
      throw err;
    }
    if (res && res.ok === false) {
      throw new Error(res.error || "Failed to refresh account");
    }
    if (res?.status) applyStatusSnapshot(res.status);
    if (res?.usage) {
      latestUsage = res.usage;
      usageFetchedAt = Date.now();
    }
    if (res?.state && typeof res.state === "object") {
      if (cachedPersonaState && typeof cachedPersonaState === "object") {
        const nextAccounts = Array.isArray(res.state.accounts) ? res.state.accounts : cachedPersonaState.accounts;
        const nextActiveId = res.state.activeAccountId ?? cachedPersonaState.activeAccountId;
        const nextConnected = res.state.oauthConnected ?? cachedPersonaState.oauthConnected;
        const nextExpires = res.state.oauthExpiresAtMs ?? cachedPersonaState.oauthExpiresAtMs;
        cachedPersonaState = {
          ...cachedPersonaState,
          accounts: nextAccounts,
          activeAccountId: nextActiveId,
          oauthConnected: nextConnected,
          oauthExpiresAtMs: nextExpires,
        };
      } else {
        cachedPersonaState = res.state;
      }
    }
    if (res?.providersState && typeof res.providersState === "object") {
      cachedProvidersState = res.providersState;
    }
    if (res?.chatgptUsage && typeof res.chatgptUsage === "object") {
      cachedChatGptUsage = res.chatgptUsage;
      lastChatGptUsageFetchAt = Date.now();
    }
    if (res?.tokenmaxxingState && typeof res.tokenmaxxingState === "object") {
      cachedTokenmaxxingState = res.tokenmaxxingState;
    }
    if (opts?.onClearError) opts.onClearError();
    if (opts?.onMutate) opts.onMutate(true);
    scheduleAccountUiRender();
    return res;
  }

  async function refreshAllAccountsFromUi(opts = {}) {
    await Promise.allSettled([
      refreshStatus(),
      refreshUsage(true),
      refreshPersonaStateCache(),
      refreshProvidersStateCache(),
      refreshTokenmaxxingStateCache(),
      refreshMinimaxLimitsIfStale(true),
      refreshChatGptUsageIfStale(true),
    ]);
    if (opts.onMutate) opts.onMutate(true);
    scheduleAccountUiRender();
  }

  function buildAccountRow(profile, opts = {}) {
    const bridge = window.agyAccountBridge;
    const inPool = profile.inPool !== false;
    const suspended = Boolean(profile.suspended);
    const rawEmail = profile.email || profile.name || "";
    const nickname = getProfileNickname(profile);
    const displayLabel = getProfileDisplayLabel(profile);
    const hidePii = isHideAccountPiiEnabled();
    const maskedLabel = getProfileTypeLabel(profile) === "Claude Desktop" ? "Claude" : "Gemini";
    const visibleLabel = hidePii ? maskedLabel : displayLabel;
    const label = hidePii
      ? maskedLabel
      : nickname && rawEmail && nickname !== rawEmail
        ? `${nickname} (${rawEmail})`
        : displayLabel;
    const planLabel = getProfilePlanLabel(profile);
    const planKey = getPlanBucketKey(planLabel);
    const isActive = inPool && isProfileActive(profile);

    const row = document.createElement("div");
    row.className = "agy-m3-pool-item agy-acct-row";
    row.dataset.profile = profile.name || "";
    if (isActive) row.setAttribute("data-active", "true");
    if (!inPool) row.setAttribute("data-excluded", "true");
    if (suspended) row.setAttribute("data-suspended", "true");

    const meta = document.createElement("div");
    meta.className = "agy-m3-account-meta";
    const nameLine = document.createElement("div");
    nameLine.className = "agy-acct-name-line";
    const emailEl = document.createElement("span");
    emailEl.className = "agy-m3-email";
    emailEl.textContent = visibleLabel;
    emailEl.title = label;

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "agy-acct-edit-btn";
    editBtn.title = "Rename";
    editBtn.setAttribute("aria-label", "Rename");
    editBtn.textContent = "Rename";

    const startNicknameEdit = () => {
      if (nameLine.dataset.editing === "true") return;
      nameLine.dataset.editing = "true";
      row.dataset.editing = "true";
      const input = document.createElement("input");
      input.type = "text";
      input.className = "agy-acct-nick-input";
      input.placeholder = "Enter name (empty to reset)";
      input.maxLength = 64;
      input.value = getProfileNickname(profile) || rawEmail || displayLabel;
      input.setAttribute("aria-label", `Rename ${rawEmail || displayLabel}`);
      let finished = false;
      const restore = () => {
        delete nameLine.dataset.editing;
        delete row.dataset.editing;
        nameLine.replaceChildren(emailEl, editBtn);
      };
      const commit = () => {
        if (finished) return;
        finished = true;
        const next = String(input.value || "").trim().slice(0, 64);
        const current = getProfileNickname(profile);
        restore();
        if (next === current) return;
        if (!current && (next === rawEmail || next === displayLabel)) return;
        const toSave = next === rawEmail ? "" : next;
        if (toSave === current) return;
        void saveProfileNicknameFromUi(profile, toSave, opts);
      };
      const cancel = () => {
        if (finished) return;
        finished = true;
        restore();
      };
      input.addEventListener("click", (ev) => ev.stopPropagation());
      input.addEventListener("dblclick", (ev) => ev.stopPropagation());
      input.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") {
          ev.preventDefault();
          commit();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          cancel();
        }
      });
      input.addEventListener("blur", () => {
        commit();
      });
      nameLine.replaceChildren(input);
      input.focus();
      if (typeof input.select === "function") input.select();
    };

    editBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      startNicknameEdit();
    });
    emailEl.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      startNicknameEdit();
    });

    nameLine.appendChild(emailEl);
    nameLine.appendChild(editBtn);
    meta.appendChild(nameLine);
    const badges = document.createElement("span");
    badges.className = "agy-acct-badges";
    const addBadge = (cls, text) => {
      const b = document.createElement("span");
      b.className = `agy-acct-badge ${cls}`;
      b.textContent = text;
      badges.appendChild(b);
      return b;
    };
    addBadge("agy-acct-badge--muted", getProfileTypeLabel(profile));
    if (suspended) addBadge("agy-acct-badge--suspended", "Suspended");
    if (!inPool) addBadge("agy-acct-badge--off", "Off");
    if (profile.inCooldown && !suspended) {
      const cdUntilMs = profile.cooldownUntil
        ? Date.parse(profile.cooldownUntil)
        : Date.now() + (Number(profile.cooldownRemainingSec) || 0) * 1000;
      const cdEl = addBadge("agy-acct-badge--cooldown", `Cooldown ${formatCooldown(profile.cooldownRemainingSec)}`);
      stampCooldownBadge(cdEl, cdUntilMs, "Cooldown ");
    }
    meta.appendChild(badges);
    row.appendChild(meta);

    const planEl = document.createElement("span");
    planEl.className = "agy-acct-plan";
    planEl.dataset.plan = planKey;
    planEl.textContent = planLabel ? `\u00b7 ${planLabel}` : "";
    planEl.title = planLabel ? `Plan: ${planLabel}` : "Plan unknown";
    row.appendChild(planEl);

    const rings = document.createElement("span");
    rings.className = "agy-acct-rings";
    for (const { col, bucket } of getProfileRingBuckets(profile.name)) {
      rings.appendChild(buildRingEl(col, bucket));
    }
    row.appendChild(rings);

    const sw = document.createElement("label");
    sw.className = "agy-provider-switch agy-acct-switch";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "agy-provider-toggle agy-acct-toggle";
    toggle.setAttribute("role", "switch");
    toggle.checked = inPool;
    toggle.setAttribute("aria-checked", inPool ? "true" : "false");
    toggle.setAttribute("aria-label", `${inPool ? "Disable" : "Enable"} ${label}`);
    toggle.title =
      suspended && !inPool
        ? "Marked suspended; turn on to clear suspension and retry this account."
        : inPool
          ? "In pool. Turn off to stop using this account."
          : "Off. Turn on to use this account.";
    const canEnable = typeof bridge?.enableProfile === "function" || typeof bridge?.switchProfile === "function";
    const canDisable = typeof bridge?.disableProfile === "function" || typeof bridge?.switchProfile === "function";
    toggle.disabled = inPool ? !canDisable : !canEnable;
    sw.addEventListener("click", (ev) => ev.stopPropagation());
    toggle.addEventListener("click", (ev) => ev.stopPropagation());
    toggle.addEventListener("change", async () => {
      const next = Boolean(toggle.checked);
      toggle.setAttribute("aria-checked", next ? "true" : "false");
      applyOptimisticProfileMutation(
        profile,
        next ? { inPool: true, suspended: false } : { inPool: false, active: false }
      );
      if (opts.onMutate) opts.onMutate(true);
      if (next) {
        const on =
          typeof bridge?.enableProfile === "function"
            ? () => bridge.enableProfile(profile.name)
            : () => bridge.switchProfile(profile.name, { poolEnabled: true });
        await runProfileBridgeCall(profile, on, opts, "Failed to enable account");
      } else {
        const off =
          typeof bridge?.disableProfile === "function"
            ? () => bridge.disableProfile(profile.name)
            : () => bridge.switchProfile(profile.name, { poolEnabled: false });
        await runProfileBridgeCall(profile, off, opts, "Failed to disable account");
      }
    });
    const track = document.createElement("span");
    track.className = "agy-provider-switch-track";
    sw.appendChild(toggle);
    sw.appendChild(track);
    sw.addEventListener("click", (ev) => ev.stopPropagation());
    row.appendChild(sw);

    row.appendChild(
      buildAccountRefreshButton(
        label,
        () => refreshSingleAccountFromUi({ provider: "antigravity", profileName: profile.name, opts }),
        opts
      )
    );

    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "agy-m3-remove-btn agy-acct-delete";
    rmBtn.title = `Delete ${label} permanently`;
    rmBtn.setAttribute("aria-label", `Delete ${label} permanently`);
    rmBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8M7 7v3.5M9 7v3.5"/></svg>';
    rmBtn.disabled = typeof bridge?.removeProfile !== "function";
    rmBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const ok = typeof window.confirm === "function" ? window.confirm(`Delete ${label}? This removes its saved login and cannot be undone.`) : true;
      if (!ok) return;
      rmBtn.disabled = true;
      applyOptimisticProfileMutation(profile, { inPool: false, active: false });
      if (opts.onMutate) opts.onMutate(true);
      const done = await runProfileBridgeCall(profile, () => bridge.removeProfile(profile.name), opts, "Failed to delete account");
      if (!done) rmBtn.disabled = false;
    });
    row.appendChild(rmBtn);

    if (inPool && typeof bridge?.switchProfile === "function") {
      row.dataset.clickable = "true";
      row.title = isAutoSwitchOn() ? "Make this the active account" : "Use only this account";
      row.addEventListener("click", async () => {
        if (row.dataset.editing === "true") return;
        applyOptimisticProfileMutation(profile, { active: true, suspended: false });
        if (opts.onMutate) opts.onMutate(true);
        await runProfileBridgeCall(profile, () => bridge.switchProfile(profile.name), opts, "Failed to switch account");
      });
    }
    return row;
  }

  function buildMinimaxAccountRow(acct, opts = {}) {
    const inPool = acct?.inPool !== false;
    const isActive = inPool && Boolean(acct?.active);
    const inCooldown = Number(acct?.cooldownUntilMs || 0) > Date.now();
    const hidePii = isHideAccountPiiEnabled();
    const rawDisplayLabel = acct?.label || acct?.userName || acct?.email || acct?.accountId || "MiniMax Account";
    const displayLabel = hidePii ? "MiniMax" : rawDisplayLabel;
    const authLabel = acct?.authMode === "api-key" ? "API Key" : "OAuth";
    const regionLabel = String(acct?.region || "en").toUpperCase();

    const row = document.createElement("div");
    row.className = "agy-m3-pool-item agy-acct-row";
    row.dataset.profile = `minimax:${acct?.id || ""}`;
    row.dataset.provider = "minimax";
    if (isActive) row.setAttribute("data-active", "true");
    if (!inPool) row.setAttribute("data-excluded", "true");

    const meta = document.createElement("div");
    meta.className = "agy-m3-account-meta";
    const nameLine = document.createElement("div");
    nameLine.className = "agy-acct-name-line";

    const emailEl = document.createElement("span");
    emailEl.className = "agy-m3-email";
    emailEl.textContent = displayLabel;
    emailEl.title = `${displayLabel} (${authLabel} - ${regionLabel})`;
    nameLine.appendChild(emailEl);
    meta.appendChild(nameLine);

    const badges = document.createElement("span");
    badges.className = "agy-acct-badges";
    const addBadge = (cls, text) => {
      const b = document.createElement("span");
      b.className = `agy-acct-badge ${cls}`;
      b.textContent = text;
      badges.appendChild(b);
      return b;
    };
    addBadge("agy-acct-badge--muted", "MiniMax");
    if (!inPool) addBadge("agy-acct-badge--off", "Off");
    if (inCooldown) {
      const cdUntilMs = Number(acct.cooldownUntilMs);
      const remSec = Math.max(1, Math.ceil((cdUntilMs - Date.now()) / 1000));
      const cdEl = addBadge("agy-acct-badge--cooldown", `Cooldown ${formatCooldown(remSec)}`);
      stampCooldownBadge(cdEl, cdUntilMs, "Cooldown ");
    }
    meta.appendChild(badges);
    row.appendChild(meta);

    const planEl = document.createElement("span");
    planEl.className = "agy-acct-plan";
    planEl.dataset.plan = "minimax";
    planEl.textContent = String(acct?.plan || "").trim();
    planEl.title = acct?.plan ? `MiniMax (${acct.plan})` : "MiniMax";
    row.appendChild(planEl);

    const rings = document.createElement("span");
    rings.className = "agy-acct-rings";
    const mmCols = [
      { id: "mm-5h", title: "MiniMax 5h", bucket: acct?.quota?.fiveHour || null },
      { id: "mm-wk", title: "MiniMax Weekly", bucket: acct?.quota?.weekly || null },
    ];
    for (const col of mmCols) {
      const bucket = col.bucket && typeof col.bucket === "object"
        ? { remainingFraction: col.bucket.remainingFraction, resetTime: col.bucket.resetTime, disabled: false }
        : null;
      rings.appendChild(buildRingEl({ id: col.id, title: col.title }, bucket));
    }
    row.appendChild(rings);

    const sw = document.createElement("label");
    sw.className = "agy-provider-switch agy-acct-switch";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "agy-provider-toggle agy-acct-toggle";
    toggle.setAttribute("role", "switch");
    toggle.checked = inPool;
    toggle.setAttribute("aria-checked", inPool ? "true" : "false");
    toggle.setAttribute("aria-label", `${inPool ? "Disable" : "Enable"} ${displayLabel}`);
    toggle.title = inPool ? "In pool. Turn off to stop using this account." : "Off. Turn on to use this account.";
    toggle.addEventListener("click", (ev) => ev.stopPropagation());
    toggle.addEventListener("change", async () => {
      const next = Boolean(toggle.checked);
      toggle.setAttribute("aria-checked", next ? "true" : "false");
      try {
        const nextSt = await personaApiFetch("/_agy/persona/minimax/accounts/pool", {
          method: "POST",
          body: { id: acct.id, inPool: next },
        });
        mergeMinimaxAccountState(nextSt);
        if (opts.onMutate) opts.onMutate(true);
        else renderAccountsViewContent(true);
      } catch (e) {
        if (opts.onError) opts.onError(String(e?.message || e || "Failed to update MiniMax account"));
      }
    });
    const track = document.createElement("span");
    track.className = "agy-provider-switch-track";
    sw.appendChild(toggle);
    sw.appendChild(track);
    sw.addEventListener("click", (ev) => ev.stopPropagation());
    row.appendChild(sw);

    const rmBtn = document.createElement("button");
    rmBtn.type = "button";
    rmBtn.className = "agy-m3-remove-btn agy-acct-delete";
    rmBtn.title = `Delete ${displayLabel} permanently`;
    rmBtn.setAttribute("aria-label", `Delete ${displayLabel} permanently`);
    rmBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8M7 7v3.5M9 7v3.5"/></svg>';
    rmBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const ok = typeof window.confirm === "function"
        ? window.confirm(`Delete ${displayLabel}? This removes its saved MiniMax login and cannot be undone.`)
        : true;
      if (!ok) return;
      rmBtn.disabled = true;
      try {
        const nextSt = await personaApiFetch("/_agy/persona/minimax/accounts/remove", {
          method: "POST",
          body: { id: acct.id },
        });
        mergeMinimaxAccountState(nextSt);
        if (opts.onMutate) opts.onMutate(true);
        else renderAccountsViewContent(true);
      } catch (e) {
        rmBtn.disabled = false;
        if (opts.onError) opts.onError(String(e?.message || e || "Failed to delete MiniMax account"));
      }
    });
    row.appendChild(
      buildAccountRefreshButton(
        displayLabel,
        () => refreshSingleAccountFromUi({ provider: "minimax", id: acct.id, opts }),
        opts
      )
    );
    row.appendChild(rmBtn);

    if (inPool) {
      row.dataset.clickable = "true";
      row.title = "Make this the active MiniMax account";
      row.addEventListener("click", async () => {
        try {
          const nextSt = await personaApiFetch("/_agy/persona/minimax/accounts/active", {
            method: "POST",
            body: { id: acct.id },
          });
          mergeMinimaxAccountState(nextSt);
          if (opts.onMutate) opts.onMutate(true);
          else renderAccountsViewContent(true);
        } catch (e) {
          if (opts.onError) opts.onError(String(e?.message || e || "Failed to switch MiniMax account"));
        }
      });
    }
    return row;
  }

  const TOKENMAXXING_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="tokenmaxxing" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 select-none" style="display:block;width:14px;height:14px;color:#10b981;">' +
    '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>' +
    "</svg>";

  function mergeMinimaxAccountState(next) {
    if (!next || typeof next !== "object") return;
    if (cachedPersonaState && typeof cachedPersonaState === "object") {
      const nextAccounts = Array.isArray(next.accounts) ? next.accounts : cachedPersonaState.accounts;
      const nextActiveId = next.activeAccountId ?? cachedPersonaState.activeAccountId;
      const nextConnected = next.oauthConnected ?? cachedPersonaState.oauthConnected;
      const nextExpires = next.oauthExpiresAtMs ?? cachedPersonaState.oauthExpiresAtMs;
      cachedPersonaState = {
        ...cachedPersonaState,
        accounts: nextAccounts,
        activeAccountId: nextActiveId,
        oauthConnected: nextConnected,
        oauthExpiresAtMs: nextExpires,
      };
      if (typeof personaStateCacheByConv !== "undefined" && personaStateCacheByConv?.values) {
        for (const entry of personaStateCacheByConv.values()) {
          if (entry && entry.state && typeof entry.state === "object") {
            entry.state = {
              ...entry.state,
              accounts: nextAccounts,
              activeAccountId: nextActiveId,
              oauthConnected: nextConnected,
              oauthExpiresAtMs: nextExpires,
            };
          }
        }
      }
    } else {
      cachedPersonaState = next;
    }
  }

  let cachedProvidersState = null;
  let providersStatePromise = null;
  let providersStateFetchGen = 0;
  let providersStateAppliedGen = 0;

  async function refreshProvidersStateCache() {
    const myGen = (providersStateFetchGen += 1);
    try {
      const st = await personaApiFetch("/_agy/providers/state");
      if (myGen < providersStateAppliedGen && cachedProvidersState) {
        return cachedProvidersState;
      }
      if (st && typeof st === "object") {
        cachedProvidersState = st;
        providersStateAppliedGen = Math.max(providersStateAppliedGen, myGen);
      }
      void orchestratorModelRolesPatch?.syncSwarmPersonaCustomModels?.(cachedPersonaState, cachedProvidersState);
      return cachedProvidersState;
    } catch {
      return cachedProvidersState;
    }
  }

  function ensureProvidersStateLoaded() {
    if (cachedProvidersState) return Promise.resolve(cachedProvidersState);
    if (!providersStatePromise) {
      providersStatePromise = refreshProvidersStateCache().finally(() => {
        providersStatePromise = null;
      });
    }
    return providersStatePromise;
  }

  function getProviderCatalog(providerId, providersStateOverride = null) {
    const provState = providersStateOverride || (typeof cachedProvidersState !== "undefined" ? cachedProvidersState : null);
    const entry = provState?.[providerId];
    if (!entry) return [];
    if (providerId === "chatgpt" || providerId === "freebuff" || providerId === "opencode") {
      if (Array.isArray(entry.allModels) && entry.allModels.length > 0) return entry.allModels;
      if (Array.isArray(entry.catalog) && entry.catalog.length > 0) return entry.catalog;
      if (Array.isArray(entry.models) && entry.models.length > 0) return entry.models;
    }
    return Array.isArray(entry.catalog) ? entry.catalog : [];
  }

  function getConnectedProviderModels(providerId, providersStateOverride = null) {
    const provState = providersStateOverride || (typeof cachedProvidersState !== "undefined" ? cachedProvidersState : null);
    const entry = provState?.[providerId];
    if (!entry) return [];
    const accounts = Array.isArray(entry.accounts) ? entry.accounts : [];
    const hasPooled = accounts.some((a) => a && a.inPool !== false);
    const catalog = getProviderCatalog(providerId, provState);
    if (providerId === "opencode") {
      const enabledIds = Array.isArray(entry.enabledModels)
        ? new Set(entry.enabledModels.map((id) => String(id)))
        : null;
      if (Array.isArray(entry.models)) {
        return entry.models;
      }
      if (enabledIds) {
        const pool =
          Array.isArray(entry.allModels) && entry.allModels.length > 0
            ? entry.allModels
            : catalog;
        return pool.filter((m) => m && enabledIds.has(String(m.id)));
      }
      const freeOn = entry.freeModelsEnabled === true;
      if (!hasPooled && !entry.connected && !freeOn) return [];
      return catalog.filter((m) => (m?.isFree ? freeOn : hasPooled || entry.connected));
    }
    if (providerId === "freebuff") {
      const enabledIds = Array.isArray(entry.enabledModels)
        ? new Set(entry.enabledModels.map((id) => String(id).trim().toLowerCase()))
        : null;
      if (Array.isArray(entry.models)) {
        return entry.models;
      }
      if (enabledIds) {
        const pool =
          Array.isArray(entry.allModels) && entry.allModels.length > 0
            ? entry.allModels
            : catalog;
        return pool.filter((m) => m && enabledIds.has(String(m.key || m.id || "").trim().toLowerCase()));
      }
      return [];
    }
    if (!hasPooled && !entry.connected) return [];
    if (providerId === "chatgpt") {
      if (Array.isArray(entry.models)) {
        return entry.models;
      }
      if (Array.isArray(entry.enabledModels)) {
        const enabledIds = new Set(entry.enabledModels.map((id) => String(id).trim().toLowerCase()));
        return catalog.filter((m) => m && enabledIds.has(String(m.id || "").trim().toLowerCase()));
      }
    }
    return catalog;
  }

  function getProviderToggleInfo(providerId, providersStateOverride = null) {
    const provState = providersStateOverride || (typeof cachedProvidersState !== "undefined" ? cachedProvidersState : null);
    const entry = provState?.[providerId];
    const toggleable = providerId === "opencode" || providerId === "freebuff" || providerId === "chatgpt";
    if (!toggleable || !entry) {
      return { toggleable: false, allModels: [], enabledSet: new Set() };
    }
    const rawAll =
      Array.isArray(entry.allModels) && entry.allModels.length > 0
        ? entry.allModels
        : getProviderCatalog(providerId, provState);
    const allModels = rawAll.filter((m) => m && (m.id || m.key));
    const enabledList = Array.isArray(entry.enabledModels)
      ? entry.enabledModels
      : Array.isArray(entry.models)
        ? entry.models.map((m) => String(m?.key || m?.id || "")).filter(Boolean)
        : [];
    const enabledSet = new Set(enabledList.map((id) => String(id).trim().toLowerCase()).filter(Boolean));
    return { toggleable: true, allModels, enabledSet };
  }

  function humanizeModelId(providerId, modelId) {
    const raw = String(modelId || "").trim();
    if (!raw) {
      if (providerId === "claude") return "Claude";
      if (providerId === "opencode") return "OpenCode";
      if (providerId === "freebuff") return "Freebuff";
      if (providerId === "chatgpt") return "ChatGPT";
      if (providerId === "aistudio") return "AI Studio";
      if (providerId === "geminiweb") return "Gemini Web";
      return "MiniMax";
    }
    const stripped = raw.includes("/") ? raw.slice(raw.lastIndexOf("/") + 1) : raw;
    const brandWordMap = {
      deepseek: "DeepSeek",
      minimax: "MiniMax",
      mimo: "MiMo",
      nemotron: "Nemotron",
      subq: "SubQ",
      qwen: "Qwen",
      llama: "Llama",
      glm: "GLM",
      gpt: "GPT",
      vl: "VL",
      xhigh: "XHigh",
      free: "Free",
      openai: "OpenAI",
      opencode: "OpenCode",
      chatgpt: "ChatGPT",
      freebuff: "Freebuff",
      claude: "Claude",
      gemini: "Gemini",
      api: "API",
      ai: "AI",
    };
    const formatModelWord = (w) => {
      const lower = w.toLowerCase();
      if (brandWordMap[lower]) return brandWordMap[lower];
      if (/^v\d+(?:\.\d+)*$/i.test(w)) return `V${w.slice(1)}`;
      if (/^m\d+(?:\.\d+)*$/i.test(w)) return `M${w.slice(1)}`;
      if (/^\d+(?:\.\d+)?b$/i.test(w)) return `${w.slice(0, -1)}B`;
      if (/^[0-9.]+$/.test(w) || /^[A-Z0-9]{2,}$/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    };
    if (/^minimax-/i.test(stripped) || /^deepseek-/i.test(stripped)) {
      return stripped.split(/[-_]+/).filter(Boolean).map(formatModelWord).join(" ");
    }
    const claudeVer = stripped.match(/^claude-([a-z]+)-(\d+)-(\d+)(?:-(.+))?$/i);
    if (claudeVer) {
      const fam = claudeVer[1].charAt(0).toUpperCase() + claudeVer[1].slice(1).toLowerCase();
      const tail = claudeVer[4] && !/^\d{8}$/.test(claudeVer[4]) ? ` ${claudeVer[4]}` : "";
      return `Claude ${fam} ${claudeVer[2]}.${claudeVer[3]}${tail}`;
    }
    const gptMatch = stripped.match(/^gpt-([0-9]+(?:\.[0-9]+)?)(?:-(.+))?$/i);
    if (gptMatch) {
      const rest = gptMatch[2]
        ? " " +
          gptMatch[2]
            .split(/[-_]+/)
            .filter(Boolean)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" ")
        : "";
      return `GPT-${gptMatch[1]}${rest}`;
    }
    const gemMatch = stripped.match(/^gemini-([0-9]+(?:\.[0-9]+)?)(?:-(.+))?$/i);
    if (gemMatch) {
      const rest = gemMatch[2]
        ? " " +
          gemMatch[2]
            .split(/[-_]+/)
            .filter(Boolean)
            .map((w) => (w.toLowerCase() === "xhigh" ? "XHigh" : w.charAt(0).toUpperCase() + w.slice(1)))
            .join(" ")
        : "";
      return `Gemini ${gemMatch[1]}${rest}`;
    }
    return stripped
      .split(/[-_]+/)
      .filter(Boolean)
      .map(formatModelWord)
      .join(" ");
  }

  function buildProviderModelLabelMap(providerId, models) {
    const list = Array.isArray(models) ? models : [];
    const baseEntries = list.map((m) => {
      const explicit = String(m?.displayName || m?.label || m?.name || "").trim();
      const rawId = String(m?.id || m?.key || "").trim();
      const base = explicit && explicit !== rawId ? explicit : humanizeModelId(providerId, rawId || explicit);
      return { rawId, base };
    });
    const groups = new Map();
    for (const entry of baseEntries) {
      const k = entry.base.toLowerCase();
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(entry);
    }
    const labelMap = new Map();
    for (const entries of groups.values()) {
      if (entries.length <= 1) {
        for (const e of entries) {
          if (e.rawId) labelMap.set(e.rawId, e.base);
        }
        continue;
      }
      const humanized = entries.map((e) => ({
        ...e,
        human: humanizeModelId(providerId, e.rawId || e.base),
      }));
      const humanCounts = new Map();
      for (const e of humanized) {
        const hk = e.human.toLowerCase();
        humanCounts.set(hk, (humanCounts.get(hk) || 0) + 1);
      }
      for (const e of humanized) {
        const hk = e.human.toLowerCase();
        const resolved =
          humanCounts.get(hk) === 1
            ? e.human
            : e.rawId
              ? `${e.human} (${e.rawId})`
              : e.base;
        if (e.rawId) labelMap.set(e.rawId, resolved);
      }
    }
    return labelMap;
  }

  function describeEmptyProviderCatalog(providerId, entry) {
    const rawErr = String(entry?.catalogError || entry?.lastError || entry?.error || "").trim();
    const status = Number(entry?.catalogErrorStatus) || 0;
    if (rawErr) {
      const detail = rawErr.length > 420 ? `${rawErr.slice(0, 417)}...` : rawErr;
      if (status > 0 && !detail.includes(String(status))) {
        return `No models available (HTTP ${status}): ${detail}`;
      }
      return `No models available: ${detail}`;
    }
    const accounts = Array.isArray(entry?.accounts) ? entry.accounts : [];
    const pooled = accounts.filter((a) => a && a.inPool !== false);
    const nowMs = Date.now();
    const cooling = pooled.filter((a) => Number(a?.cooldownUntilMs) > nowMs);
    if (pooled.length > 0 && cooling.length === pooled.length) {
      const soonest = Math.min(...cooling.map((a) => Number(a.cooldownUntilMs)));
      const secs = Math.max(1, Math.ceil((soonest - nowMs) / 1000));
      return `No models available: account cooling down (${secs}s remaining).`;
    }
    const msg = String(entry?.statusMessage || entry?.message || "").trim();
    if (msg) return msg;
    return `Connected to ${providerId === "aistudio" ? "AI Studio" : providerId === "geminiweb" ? "Gemini Web" : providerId}, but no models were returned by the upstream catalog.`;
  }

  function getProviderModelLabel(providerId, modelId, providersStateOverride = null) {
    const catalog = getProviderCatalog(providerId, providersStateOverride);
    const target = String(modelId || "").trim().toLowerCase();
    const targetBare = target.replace(/^models\//, "");
    const found = catalog.find((m) => {
      const id = String(m?.id || m?.key || "").trim().toLowerCase();
      return id === target || (targetBare && id.replace(/^models\//, "") === targetBare);
    });
    const explicit = String(found?.displayName || found?.label || found?.name || "").trim();
    if (explicit) return explicit;
    return humanizeModelId(providerId, modelId);
  }

  function formatClaudeTierLabel(acct) {
    const rawPlan = String(acct?.plan || acct?.tier || acct?.subscriptionType || "").trim();
    const cleaned = rawPlan.replace(/^claude\s+/i, "").trim();
    if (cleaned) {
      const titled = cleaned
        .split(/[\s_-]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(" ");
      return `Claude ${titled}`;
    }
    if (acct?.authMode === "api-key") return "Claude API";
    return "Claude";
  }

  function buildProviderAccountRow(providerId, acct, opts = {}) {
    const providerName =
      providerId === "claude"
        ? "Claude"
        : providerId === "opencode"
          ? "OpenCode"
          : providerId === "freebuff"
            ? "Freebuff"
            : providerId === "chatgpt"
              ? "ChatGPT"
              : providerId === "geminiweb"
                ? "Gemini Web"
                : providerId === "aistudio"
                  ? "AI Studio"
                  : String(providerId || "Provider");
    const inPool = acct?.inPool !== false;
    const isActive = inPool && Boolean(acct?.active);
    const inCooldown = Number(acct?.cooldownUntilMs || 0) > Date.now();
    const isClaudeProvider = providerId === "claude";
    const claudeTierLabel = isClaudeProvider ? formatClaudeTierLabel(acct) : "";
    const hidePii = isHideAccountPiiEnabled();
    const rawEmailOrId = String(acct?.email || (acct?.label && String(acct.label).includes("@") ? acct.label : "") || acct?.label || acct?.id || "").trim();
    const displayLabel = isClaudeProvider
      ? claudeTierLabel
      : hidePii
        ? providerName
        : (acct?.label || acct?.email || acct?.id || providerName);
    const authLabel =
      acct?.authMode === "oauth"
        ? "OAuth"
        : acct?.authMode === "browser-session"
          ? "Browser Session"
          : "API Key";

    const row = document.createElement("div");
    row.className = "agy-m3-pool-item agy-acct-row";
    row.dataset.profile = `${providerId}:${acct?.id || ""}`;
    row.dataset.provider = providerId;
    if (isClaudeProvider && rawEmailOrId && !hidePii) {
      row.title = `${claudeTierLabel} (${rawEmailOrId})`;
    }
    if (inPool) row.setAttribute("data-clickable", "true");
    if (isActive) row.setAttribute("data-active", "true");
    if (!inPool) row.setAttribute("data-excluded", "true");

    row.addEventListener("click", async () => {
      if (!inPool || isActive || !acct?.id) return;
      try {
        await personaApiFetch(`/_agy/providers/${providerId}/accounts/active`, {
          method: "POST",
          body: { id: acct.id },
        });
        await refreshProvidersStateCache();
        if (opts.onMutate) opts.onMutate(true);
      } catch (err) {
        if (opts.onError) opts.onError(String(err?.message || err));
      }
    });

    const meta = document.createElement("div");
    meta.className = "agy-m3-account-meta";
    const nameLine = document.createElement("div");
    nameLine.className = "agy-acct-name-line";

    const nameEl = document.createElement("span");
    nameEl.className = "agy-m3-email";
    nameEl.textContent = displayLabel;
    nameEl.title = isClaudeProvider
      ? (!hidePii && rawEmailOrId ? `${rawEmailOrId} (${authLabel})` : `${claudeTierLabel} (${authLabel})`)
      : `${displayLabel} (${providerName} - ${authLabel})`;
    nameLine.appendChild(nameEl);
    meta.appendChild(nameLine);

    const badges = document.createElement("span");
    badges.className = "agy-acct-badges";
    const addBadge = (cls, text) => {
      const b = document.createElement("span");
      b.className = `agy-acct-badge ${cls}`;
      b.textContent = text;
      badges.appendChild(b);
      return b;
    };
    addBadge("agy-acct-badge--muted", providerName);
    if (!inPool) addBadge("agy-acct-badge--off", "Off");
    if (inCooldown) {
      const cdUntilMs = Number(acct.cooldownUntilMs);
      const remSec = Math.max(1, Math.ceil((cdUntilMs - Date.now()) / 1000));
      const cdEl = addBadge("agy-acct-badge--cooldown", `Cooldown ${formatCooldown(remSec)}`);
      stampCooldownBadge(cdEl, cdUntilMs, "Cooldown ");
    }
    if (providerId === "freebuff") {
      const fbAcctUsage = acct?.usage || cachedProvidersState?.freebuff?.usage || null;
      if (fbAcctUsage?.accountSuspended) {
        const suspBadge = addBadge("agy-acct-badge--suspended", "Suspended");
        suspBadge.style.cursor = "pointer";
        suspBadge.title = fbAcctUsage.error || "Freebuff account is suspended; click to sign in with another account";
        suspBadge.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (typeof openAddAccountModal === "function") openAddAccountModal("freebuff");
        });
      } else if (fbAcctUsage?.authExpired) {
        const reauthBadge = addBadge("agy-acct-badge--cooldown", "Re-sign in");
        reauthBadge.style.cursor = "pointer";
        reauthBadge.title = fbAcctUsage.error || "Freebuff token expired; click to sign in again";
        reauthBadge.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (typeof openAddAccountModal === "function") openAddAccountModal("freebuff");
        });
      }
    }
    if (providerId === "aistudio") {
      const aisErrCode = String(cachedProvidersState?.aistudio?.catalogErrorCode || "");
      const aisErrMsg = String(cachedProvidersState?.aistudio?.catalogError || "").trim();
      const aisErrStatus = Number(cachedProvidersState?.aistudio?.catalogErrorStatus) || 0;
      const needsScopeFix =
        aisErrCode === "insufficient_scopes" ||
        aisErrCode === "reauth_required" ||
        (aisErrStatus === 403 && /insufficient authentication scopes|lacks the generative-language scope/i.test(aisErrMsg));
      if (needsScopeFix) {
        const badgeLabel = "Re-auth";
        const aisBadge = addBadge("agy-acct-badge--cooldown", badgeLabel);
        aisBadge.style.cursor = "pointer";
        aisBadge.title = aisErrMsg || "AI Studio token needs Google OAuth sign-in with the generative-language scope.";
        aisBadge.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (typeof openAddAccountModal === "function") openAddAccountModal("aistudio");
        });
      }
    }
    meta.appendChild(badges);
    row.appendChild(meta);

    const planEl = document.createElement("span");
    planEl.className = "agy-acct-plan";
    planEl.dataset.plan = providerId;
    if (providerId === "freebuff") {
      const fbUsage = acct?.usage || cachedProvidersState?.freebuff?.usage || null;
      const fbPlanBase = String(fbUsage?.plan || acct?.plan || "Free").trim();
      if (fbUsage?.accountSuspended) {
        planEl.textContent = "Suspended";
        planEl.title = fbUsage.error || "Freebuff account is suspended";
      } else if (fbUsage?.authExpired) {
        planEl.textContent = "Re-sign in";
        planEl.title = fbUsage.error || "Freebuff auth expired; click to sign in again";
        planEl.style.cursor = "pointer";
        planEl.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (typeof openAddAccountModal === "function") openAddAccountModal("freebuff");
        });
      } else if (fbUsage?.daily) {
        planEl.textContent = `${fbPlanBase} · ${fbUsage.daily.remaining}/${fbUsage.daily.limit} FB`;
        planEl.title = `Freebuff ${fbPlanBase}: ${fbUsage.daily.remaining}/${fbUsage.daily.limit} Freebucks${fbUsage.stale ? " (cached)" : ""}`;
      } else {
        planEl.textContent = fbPlanBase;
        planEl.title = `Freebuff (${fbPlanBase})`;
      }
    } else {
      planEl.textContent = String(acct?.plan || "").trim();
      planEl.title = acct?.plan ? `${providerName} (${acct.plan})` : providerName;
    }
    row.appendChild(planEl);

    const rings = document.createElement("span");
    rings.className = "agy-acct-rings";
    const opencodeUsageEnabled =
      providerId === "opencode" &&
      (inPool || cachedProvidersState?.opencode?.freeModelsEnabled === true);
    const ocQuota = opencodeUsageEnabled ? acct?.quota || acct?.usage || cachedProvidersState?.opencode?.usage : null;
    if (opencodeUsageEnabled && (ocQuota?.fiveHour || ocQuota?.weekly)) {
      const ocCols = [
        { id: "oc-5h", title: "OpenCode 5h", bucket: ocQuota?.fiveHour || null },
        { id: "oc-wk", title: "OpenCode Weekly", bucket: ocQuota?.weekly || null },
      ];
      for (const col of ocCols) {
        const bucket =
          col.bucket && typeof col.bucket === "object"
            ? { remainingFraction: col.bucket.remainingFraction, resetTime: col.bucket.resetTime, disabled: false }
            : null;
        rings.appendChild(buildRingEl({ id: col.id, title: col.title }, bucket));
      }
    }
    if (providerId === "aistudio") {
      const aisQuota = acct?.usage || acct?.quota || cachedProvidersState?.aistudio?.usage || null;
      if (aisQuota?.fiveHour || aisQuota?.weekly) {
        const aisCols = [
          { id: "ais-5h", title: "AI Studio 5h", bucket: aisQuota?.fiveHour || null },
          { id: "ais-wk", title: "AI Studio Weekly", bucket: aisQuota?.weekly || null },
        ];
        for (const col of aisCols) {
          const bucket =
            col.bucket && typeof col.bucket === "object"
              ? { remainingFraction: col.bucket.remainingFraction, resetTime: col.bucket.resetTime, disabled: false }
              : null;
          rings.appendChild(buildRingEl({ id: col.id, title: col.title }, bucket));
        }
      }
    }
    if (providerId === "freebuff") {
      const fbUsage = acct?.usage || cachedProvidersState?.freebuff?.usage || null;
      const fbBucket =
        fbUsage?.daily ||
        fbUsage?.fiveHour ||
        fbUsage?.lastKnownUsage?.daily ||
        null;
      if (fbBucket && typeof fbBucket.remainingFraction === "number") {
        const isLastKnown = !fbUsage?.daily && Boolean(fbUsage?.lastKnownUsage?.daily);
        const dailyInfo = fbUsage?.daily || fbUsage?.lastKnownUsage?.daily || null;
        const fbTitle = dailyInfo
          ? `Freebuff Daily (${dailyInfo.remaining}/${dailyInfo.limit} Freebucks${isLastKnown ? ", last known" : fbUsage?.stale ? ", cached" : ""})`
          : "Freebuff Daily";
        rings.appendChild(
          buildRingEl(
            { id: "fb-daily", title: fbTitle },
            { remainingFraction: fbBucket.remainingFraction, resetTime: fbBucket.resetTime || null, disabled: false }
          )
        );
      }
    }
    row.appendChild(rings);

    const sw = document.createElement("label");
    sw.className = "agy-provider-switch agy-acct-switch";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "agy-provider-toggle agy-acct-toggle";
    toggle.setAttribute("role", "switch");
    toggle.checked = inPool;
    toggle.setAttribute("aria-checked", inPool ? "true" : "false");
    toggle.setAttribute("aria-label", `${inPool ? "Disable" : "Enable"} ${displayLabel}`);
    toggle.addEventListener("click", (ev) => ev.stopPropagation());
    toggle.addEventListener("change", async () => {
      const next = Boolean(toggle.checked);
      toggle.setAttribute("aria-checked", next ? "true" : "false");
      try {
        await personaApiFetch(`/_agy/providers/${providerId}/accounts/pool`, {
          method: "POST",
          body: { id: acct.id, inPool: next },
        });
        await refreshProvidersStateCache();
        if (opts.onMutate) opts.onMutate(false);
      } catch (err) {
        toggle.checked = !next;
        toggle.setAttribute("aria-checked", !next ? "true" : "false");
        if (opts.onError) opts.onError(String(err?.message || err));
      }
    });
    const track = document.createElement("span");
    track.className = "agy-provider-switch-track";
    sw.appendChild(toggle);
    sw.appendChild(track);
    row.appendChild(sw);

    row.appendChild(
      buildAccountRefreshButton(
        displayLabel,
        () => refreshSingleAccountFromUi({ provider: providerId, id: acct.id, opts }),
        opts
      )
    );

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "agy-m3-remove-btn agy-acct-remove";
    delBtn.textContent = "\u00d7";
    delBtn.title = `Remove ${displayLabel}`;
    delBtn.setAttribute("aria-label", `Remove ${displayLabel}`);
    delBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (typeof window.confirm === "function" && !window.confirm(`Remove ${displayLabel}?`)) {
        return;
      }
      delBtn.disabled = true;
      try {
        await personaApiFetch(`/_agy/providers/${providerId}/accounts/remove`, {
          method: "POST",
          body: { id: acct.id },
        });
        await refreshProvidersStateCache();
        if (opts.onMutate) opts.onMutate(true);
      } catch (err) {
        delBtn.disabled = false;
        if (opts.onError) opts.onError(String(err?.message || err));
      }
    });
    row.appendChild(delBtn);

    return row;
  }

  let cachedTokenmaxxingState = null;
  let tokenmaxxingStatePromise = null;

  async function refreshTokenmaxxingStateCache() {
    try {
      const st = await personaApiFetch("/_agy/tokenmaxxing/state");
      cachedTokenmaxxingState = st && typeof st === "object" ? st : null;
      return cachedTokenmaxxingState;
    } catch {
      return cachedTokenmaxxingState;
    }
  }

  function ensureTokenmaxxingStateLoaded() {
    if (cachedTokenmaxxingState) return Promise.resolve(cachedTokenmaxxingState);
    if (!tokenmaxxingStatePromise) {
      tokenmaxxingStatePromise = refreshTokenmaxxingStateCache().finally(() => {
        tokenmaxxingStatePromise = null;
      });
    }
    return tokenmaxxingStatePromise;
  }

  function buildTokenmaxxingAccountRow(acct, tmState, opts = {}) {
    const enabled = isModEnabled("tokenmaxxing");
    const hidePii = isHideAccountPiiEnabled();
    const login = acct?.user?.login || acct?.login || tmState?.user?.login || "";
    const displayLabel = hidePii ? "Tokenmaxxing" : (login ? `@${login}` : "Tokenmaxxing");
    const acctId = String(acct?.id || "");
    const activeId = String(tmState?.activeAccountId || "");
    const isActive = acctId ? acctId === activeId : true;
    const daemonActive = isActive && Boolean(tmState?.timerActive);
    const sessions = Number(isActive ? tmState?.syncedSessions || 0 : acct?.syncedSessions || 0);

    const row = document.createElement("div");
    row.className = "agy-m3-pool-item agy-acct-row";
    row.dataset.profile = `tokenmaxxing:${acctId || "main"}`;
    row.dataset.provider = "tokenmaxxing";
    row.setAttribute("data-clickable", "true");
    if (isActive) row.setAttribute("data-active", "true");
    if (!enabled) row.setAttribute("data-excluded", "true");

    row.addEventListener("click", async () => {
      if (!acctId || isActive) return;
      try {
        await personaApiFetch("/_agy/tokenmaxxing/accounts/active", {
          method: "POST",
          body: { id: acctId },
        });
        await refreshTokenmaxxingStateCache();
        if (opts.onMutate) opts.onMutate(true);
      } catch (err) {
        if (opts.onError) opts.onError(String(err?.message || err));
      }
    });

    const meta = document.createElement("div");
    meta.className = "agy-m3-account-meta";
    const nameLine = document.createElement("div");
    nameLine.className = "agy-acct-name-line";

    const nameEl = document.createElement("span");
    nameEl.className = "agy-m3-email";
    nameEl.textContent = displayLabel;
    nameEl.title = hidePii
      ? "Tokenmaxxing"
      : isActive
        ? formatTokenmaxxingStatusSummary(tmState)
        : displayLabel;
    nameLine.appendChild(nameEl);
    meta.appendChild(nameLine);

    const badges = document.createElement("span");
    badges.className = "agy-acct-badges";
    const badge = document.createElement("span");
    badge.className = "agy-acct-badge agy-acct-badge--muted";
    badge.textContent = "Tokenmaxxing";
    badges.appendChild(badge);
    if (!enabled) {
      const offBadge = document.createElement("span");
      offBadge.className = "agy-acct-badge agy-acct-badge--off";
      offBadge.textContent = "Off";
      badges.appendChild(offBadge);
    }
    meta.appendChild(badges);
    row.appendChild(meta);

    const planEl = document.createElement("span");
    planEl.className = "agy-acct-plan";
    planEl.dataset.plan = "tokenmaxxing";
    const lbRank = Number(tmState?.leaderboardRank);
    const hasLbRank = Number.isFinite(lbRank) && lbRank > 0;
    const lbSpend = Number(tmState?.leaderboardSpendUsd);
    const lbPeriod = String(tmState?.leaderboardPeriod || "30d").trim();
    planEl.textContent = hasLbRank ? `#${lbRank}` : "";
    planEl.title = hasLbRank
      ? Number.isFinite(lbSpend)
        ? `Rank #${lbRank} ($${lbSpend.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} spend, ${lbPeriod})`
        : `Rank #${lbRank} (${lbPeriod})`
      : "Tokenmaxxing usage sync";
    row.appendChild(planEl);

    const rings = document.createElement("span");
    rings.className = "agy-acct-rings agy-acct-tm-rings";
    const syncBtn = document.createElement("button");
    syncBtn.type = "button";
    syncBtn.className = "agy-acct-tm-sync";
    syncBtn.textContent = sessions > 0 ? `${sessions} \u00b7 Sync` : "Sync";
    syncBtn.title = "Sync Tokenmaxxing usage now";
    syncBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      syncBtn.disabled = true;
      syncBtn.textContent = "Syncing...";
      try {
        await personaApiFetch("/_agy/tokenmaxxing/sync", { method: "POST" });
        await refreshTokenmaxxingStateCache();
        if (opts.onMutate) opts.onMutate(false);
      } catch (err) {
        if (opts.onError) opts.onError(String(err?.message || err));
      } finally {
        syncBtn.disabled = false;
        const latestSess = Number(isActive ? cachedTokenmaxxingState?.syncedSessions || sessions : sessions);
        syncBtn.textContent = latestSess > 0 ? `${latestSess} \u00b7 Sync` : "Sync";
      }
    });
    rings.appendChild(syncBtn);
    row.appendChild(rings);

    const sw = document.createElement("label");
    sw.className = "agy-provider-switch agy-acct-switch";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.className = "agy-provider-toggle agy-acct-toggle";
    toggle.setAttribute("role", "switch");
    toggle.checked = enabled;
    toggle.setAttribute("aria-checked", enabled ? "true" : "false");
    toggle.setAttribute("aria-label", `${enabled ? "Disable" : "Enable"} Tokenmaxxing sync`);
    toggle.addEventListener("click", (ev) => ev.stopPropagation());
    toggle.addEventListener("change", async () => {
      const next = Boolean(toggle.checked);
      toggle.setAttribute("aria-checked", next ? "true" : "false");
      await setModEnabled("tokenmaxxing", next);
      if (opts.onMutate) opts.onMutate(false);
    });
    const track = document.createElement("span");
    track.className = "agy-provider-switch-track";
    sw.appendChild(toggle);
    sw.appendChild(track);
    row.appendChild(sw);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "agy-m3-remove-btn agy-acct-remove";
    delBtn.textContent = "\u00d7";
    delBtn.title = "Disconnect Tokenmaxxing";
    delBtn.setAttribute("aria-label", `Disconnect ${displayLabel}`);
    delBtn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (typeof window.confirm === "function" && !window.confirm(`Disconnect ${displayLabel}?`)) {
        return;
      }
      delBtn.disabled = true;
      try {
        if (acctId) {
          await personaApiFetch("/_agy/tokenmaxxing/accounts/remove", {
            method: "POST",
            body: { id: acctId },
          });
        } else {
          await personaApiFetch("/_agy/tokenmaxxing/logout", { method: "POST" });
        }
        cachedTokenmaxxingState = null;
        await refreshTokenmaxxingStateCache();
        if (opts.onMutate) opts.onMutate(true);
      } catch (err) {
        delBtn.disabled = false;
        if (opts.onError) opts.onError(String(err?.message || err));
      }
    });
    row.appendChild(
      buildAccountRefreshButton(
        displayLabel,
        () => refreshSingleAccountFromUi({ provider: "tokenmaxxing", id: acctId, opts }),
        opts
      )
    );
    row.appendChild(delBtn);

    return row;
  }

  let accountsScrollActiveUntil = 0;
  let accountsScrollRafId = null;
  let deferredAccountsRenderForce = null;

  function isAccountsScrolling() {
    return Date.now() < accountsScrollActiveUntil;
  }

  function flushDeferredAccountsRender() {
    accountsScrollRafId = null;
    if (isAccountsScrolling()) {
      if (typeof window.requestAnimationFrame === "function") {
        accountsScrollRafId = window.requestAnimationFrame(flushDeferredAccountsRender);
      } else {
        accountsScrollRafId = setTimeout(flushDeferredAccountsRender, 64);
      }
      return;
    }
    if (deferredAccountsRenderForce !== null) {
      const nextForce = deferredAccountsRenderForce;
      deferredAccountsRenderForce = null;
      if (typeof renderAccountsViewContent === "function") {
        renderAccountsViewContent(nextForce);
      }
    }
  }

  let accountsScrollSignalRafId = null;

  function bindAccountsScrollGuard(el) {
    if (!el || typeof el.addEventListener !== "function") return;
    if (el.dataset?.agyScrollBound === "1") return;
    if (el.dataset) el.dataset.agyScrollBound = "1";
    const onScrollActivity = () => {
      accountsScrollActiveUntil = Date.now() + 180;
      if (accountsScrollSignalRafId !== null) return;
      const schedule = () => {
        accountsScrollSignalRafId = null;
        accountsScrollActiveUntil = Date.now() + 180;
        if (accountsScrollRafId === null && deferredAccountsRenderForce !== null) {
          if (typeof window.requestAnimationFrame === "function") {
            accountsScrollRafId = window.requestAnimationFrame(flushDeferredAccountsRender);
          } else {
            accountsScrollRafId = setTimeout(flushDeferredAccountsRender, 64);
          }
        }
      };
      if (typeof window.requestAnimationFrame === "function") {
        accountsScrollSignalRafId = window.requestAnimationFrame(schedule);
      } else {
        schedule();
      }
    };
    el.addEventListener("scroll", onScrollActivity, { passive: true });
    el.addEventListener("wheel", onScrollActivity, { passive: true });
  }

  function computeProfileRowSig(p, hidePii) {
    const planLabel = getProfilePlanLabel(p) || "";
    const nick = getProfileNickname(p);
    const cdBucket = p.inCooldown ? Math.floor((Number(p.cooldownRemainingSec) || 0) / 30) : 0;
    return [
      hidePii ? "1" : "0",
      p.email || "",
      nick,
      planLabel,
      p.authMethod || "",
      p.hasCredentials ? "1" : "0",
      p.inPool === false ? "0" : "1",
      p.active ? "1" : "0",
      cdBucket,
      p.suspended ? "1" : "0",
      getProfileQuotaLine(p.name) || "",
      getProfileRingSig(p.name),
    ].join(":");
  }

  function computeGenericAcctRowSig(prefix, acct, hidePii) {
    const inCooldown = Number(acct?.cooldownUntilMs || 0) > Date.now();
    return [
      prefix,
      hidePii ? "1" : "0",
      acct?.id || "",
      acct?.email || "",
      acct?.label || "",
      acct?.plan || "",
      acct?.authMode || "",
      acct?.inPool === false ? "0" : "1",
      acct?.active ? "1" : "0",
      inCooldown ? "1" : "0",
      acct?.usage?.plan || "",
      acct?.usage?.accountSuspended ? "1" : "0",
      acct?.usage?.authExpired ? "1" : "0",
      acct?.quota ? JSON.stringify(acct.quota) : "",
    ].join(":");
  }

  function renderAccountRows(container, opts = {}) {
    const { all } = collectAccountProfiles();
    const minimaxAccounts = Array.isArray(cachedPersonaState?.accounts) ? cachedPersonaState.accounts.filter(Boolean) : [];
    const minimaxPooled = minimaxAccounts.filter((a) => a.inPool !== false);
    const knownProviderOrder = ["claude", "aistudio", "geminiweb", "opencode", "freebuff", "chatgpt"];
    const providerBuckets = [];
    const seenProviderIds = new Set();
    const provErrors = [];
    const provStateObj = cachedProvidersState && typeof cachedProvidersState === "object" ? cachedProvidersState : null;
    if (provStateObj) {
      for (const pid of [...knownProviderOrder, ...Object.keys(provStateObj)]) {
        if (!pid || seenProviderIds.has(pid)) continue;
        seenProviderIds.add(pid);
        const entry = provStateObj[pid];
        if (!entry || typeof entry !== "object") continue;
        if (typeof entry.error === "string" && entry.error.trim()) {
          provErrors.push(`${pid}: ${entry.error.trim()}`);
        }
        const accts = Array.isArray(entry.accounts) ? entry.accounts.filter(Boolean) : [];
        if (accts.length > 0) {
          providerBuckets.push({ providerId: pid, accounts: accts });
        }
      }
    }
    const tmAccounts = Array.isArray(cachedTokenmaxxingState?.accounts) && cachedTokenmaxxingState.accounts.length > 0
      ? cachedTokenmaxxingState.accounts
      : cachedTokenmaxxingState?.connected
        ? [cachedTokenmaxxingState]
        : [];

    if (!latestStatus) {
      void refreshStatus().then(() => {
        if (opts.onMutate) opts.onMutate(false);
      });
    }
    if (!cachedPersonaState) {
      void ensurePersonaStateLoaded().then(() => {
        if (opts.onMutate) opts.onMutate(false);
      });
    } else if (minimaxPooled.some((a) => !a?.quota)) {
      void refreshMinimaxLimitsIfStale(false).then(() => {
        if (opts.onMutate) opts.onMutate(false);
      });
    }
    if (!cachedProvidersState) {
      void ensureProvidersStateLoaded().then(() => {
        if (opts.onMutate) opts.onMutate(false);
      });
    }
    if (!cachedTokenmaxxingState) {
      void ensureTokenmaxxingStateLoaded().then(() => {
        if (opts.onMutate) opts.onMutate(false);
      });
    }

    const hidePii = typeof isHideAccountPiiEnabled === "function" ? isHideAccountPiiEnabled() : false;
    const rowSigProfile = (p) => {
      if (typeof computeProfileRowSig === "function") return computeProfileRowSig(p, hidePii);
      return `${hidePii ? 1 : 0}:${p?.name || ""}:${p?.email || ""}:${p?.active ? 1 : 0}:${p?.inPool === false ? 0 : 1}`;
    };
    const rowSigGeneric = (prefix, acct) => {
      if (typeof computeGenericAcctRowSig === "function") return computeGenericAcctRowSig(prefix, acct, hidePii);
      return `${prefix}:${hidePii ? 1 : 0}:${acct?.id || ""}:${acct?.active ? 1 : 0}:${acct?.inPool === false ? 0 : 1}`;
    };
    const tmEnabled = typeof isModEnabled === "function" ? isModEnabled("tokenmaxxing") : true;
    const desiredRows = [];
    for (const p of all) {
      desiredRows.push({
        key: String(p?.name || ""),
        sig: rowSigProfile(p),
        label: p?.email || p?.name || "antigravity",
        build: () => buildAccountRow(p, opts),
      });
    }
    for (const acct of minimaxAccounts) {
      desiredRows.push({
        key: `minimax:${acct?.id || ""}`,
        sig: rowSigGeneric("minimax", acct),
        label: `minimax:${acct?.id || ""}`,
        build: () => buildMinimaxAccountRow(acct, opts),
      });
    }
    for (const bucket of providerBuckets) {
      for (const acct of bucket.accounts) {
        desiredRows.push({
          key: `${bucket.providerId}:${acct?.id || ""}`,
          sig: rowSigGeneric(bucket.providerId, acct),
          label: `${bucket.providerId}:${acct?.id || ""}`,
          build: () => buildProviderAccountRow(bucket.providerId, acct, opts),
        });
      }
    }
    for (const tmAcct of tmAccounts) {
      const tmId = String(tmAcct?.id || tmAcct?.email || "main");
      desiredRows.push({
        key: `tokenmaxxing:${tmId}`,
        sig: rowSigGeneric("tokenmaxxing", tmAcct) + `:${tmEnabled ? "1" : "0"}`,
        label: "tokenmaxxing",
        build: () => buildTokenmaxxingAccountRow(tmAcct, cachedTokenmaxxingState, opts),
      });
    }

    const rowErrors = [...provErrors];
    const buildRowSafely = (spec) => {
      try {
        const node = spec.build();
        if (node && node.dataset) {
          node.dataset.agyRowSig = spec.sig;
        }
        return node;
      } catch (err) {
        rowErrors.push(`${spec.label}: ${String(err?.message || err || "Failed to render account")}`);
        return null;
      }
    };

    const existingList = opts.existingList || null;
    if (existingList) {
      const prevScrollTop = existingList.scrollTop || 0;
      if (typeof bindAccountsScrollGuard === "function") bindAccountsScrollGuard(existingList);
      const existingByKey = new Map();
      const children = Array.from(existingList.children || []);
      let headerEl = null;
      let emptyEl = null;
      for (const ch of children) {
        if (ch.classList?.contains("agy-acct-head")) {
          headerEl = ch;
        } else if (ch.classList?.contains("agy-acct-empty")) {
          emptyEl = ch;
        } else if (ch.classList?.contains("agy-acct-row")) {
          const k = String(ch.dataset?.profile || "");
          if (k && !existingByKey.has(k)) {
            existingByKey.set(k, ch);
          } else {
            ch.remove();
          }
        }
      }

      if (desiredRows.length > 0) {
        if (emptyEl) emptyEl.remove();
        if (!headerEl) {
          headerEl = buildAccountHeaderRow();
          existingList.insertBefore(headerEl, existingList.firstChild || null);
        }
      } else {
        if (headerEl) headerEl.remove();
        if (!emptyEl) {
          emptyEl = document.createElement("div");
          emptyEl.className = "agy-m3-section-label agy-acct-empty";
          emptyEl.textContent = "No accounts in pool yet. Add or sync an account below.";
          existingList.appendChild(emptyEl);
        }
      }

      const usedKeys = new Set();
      let cursor = headerEl ? headerEl.nextElementSibling || null : null;
      for (let i = 0; i < desiredRows.length; i += 1) {
        const spec = desiredRows[i];
        usedKeys.add(spec.key);
        const existingRow = existingByKey.get(spec.key);
        let rowNode = null;
        if (existingRow && existingRow.dataset?.agyRowSig === spec.sig) {
          rowNode = existingRow;
        } else {
          rowNode = buildRowSafely(spec);
          if (existingRow && rowNode) {
            const wasCursor = existingRow === cursor;
            existingList.insertBefore(rowNode, existingRow);
            existingRow.remove();
            if (wasCursor) cursor = rowNode;
          } else if (existingRow && !rowNode) {
            if (existingRow === cursor) cursor = existingRow.nextElementSibling || null;
            existingRow.remove();
            continue;
          }
        }
        if (!rowNode) continue;
        if (rowNode !== cursor) {
          existingList.insertBefore(rowNode, cursor);
        } else {
          cursor = rowNode.nextElementSibling || null;
        }
      }

      for (const [k, oldRow] of existingByKey.entries()) {
        if (!usedKeys.has(k)) {
          oldRow.remove();
        }
      }

      if (prevScrollTop > 0) existingList.scrollTop = prevScrollTop;
      if (rowErrors.length > 0 && typeof opts.onError === "function") {
        opts.onError(rowErrors.join(" | "));
      }
      return;
    }

    const list = document.createElement("div");
    list.className = "agy-m3-account-list agy-acct-list";
    if (typeof bindAccountsScrollGuard === "function") bindAccountsScrollGuard(list);
    const totalAccounts = desiredRows.length;
    if (totalAccounts > 0) {
      list.appendChild(buildAccountHeaderRow());
    }
    for (let i = 0; i < desiredRows.length; i += 1) {
      const node = buildRowSafely(desiredRows[i]);
      if (node) list.appendChild(node);
    }
    if (totalAccounts === 0) {
      const empty = document.createElement("div");
      empty.className = "agy-m3-section-label agy-acct-empty";
      empty.textContent = "No accounts in pool yet. Add or sync an account below.";
      list.appendChild(empty);
    }
    if (rowErrors.length > 0 && typeof opts.onError === "function") {
      opts.onError(rowErrors.join(" | "));
    }
    container.appendChild(list);
  }

  function renderUnifiedProviderAccounts(container, opts = {}) {
    const { onMutate = null, onError = null } = opts;
    const enabledMap = loadProviderEnabledMap();

    for (const provider of ACCOUNT_PROVIDERS) {
      const isEnabled = enabledMap[provider.id] !== false;

      const card = document.createElement("div");
      card.className = "agy-card agy-provider-card";
      card.dataset.providerId = provider.id;
      card.dataset.providerEnabled = isEnabled ? "true" : "false";

      const header = document.createElement("div");
      header.className = "agy-provider-header";

      const piiControl = document.createElement("label");
      piiControl.className = "agy-hide-pii-control";
      const piiSwitch = document.createElement("span");
      piiSwitch.className = "agy-provider-switch";
      const piiToggle = document.createElement("input");
      piiToggle.type = "checkbox";
      piiToggle.className = "agy-provider-toggle";
      piiToggle.setAttribute("role", "switch");
      const piiChecked = isHideAccountPiiEnabled();
      piiToggle.checked = piiChecked;
      piiToggle.setAttribute("aria-checked", piiChecked ? "true" : "false");
      piiToggle.setAttribute("aria-label", "Hide PII in account list");
      const piiTrack = document.createElement("span");
      piiTrack.className = "agy-provider-switch-track";
      piiSwitch.appendChild(piiToggle);
      piiSwitch.appendChild(piiTrack);
      const piiText = document.createElement("span");
      piiText.textContent = "Hide PII";
      piiControl.appendChild(piiSwitch);
      piiControl.appendChild(piiText);
      piiToggle.addEventListener("change", () => {
        const next = Boolean(piiToggle.checked);
        piiToggle.setAttribute("aria-checked", next ? "true" : "false");
        setHideAccountPiiEnabled(next);
        if (onMutate) onMutate(true);
      });
      header.appendChild(piiControl);

      const actions = document.createElement("div");
      actions.className = "agy-provider-actions";
      actions.style.marginLeft = "auto";

      const errBanner = document.createElement("div");
      errBanner.className = "agy-status-msg agy-acct-error-banner";
      errBanner.setAttribute("role", "status");
      errBanner.setAttribute("aria-live", "polite");
      errBanner.hidden = true;
      const reportError = (msg) => {
        const text = String(msg || "").trim();
        if (!text) {
          errBanner.hidden = true;
          errBanner.textContent = "";
          errBanner.removeAttribute("data-error");
          return;
        }
        errBanner.textContent = text;
        errBanner.setAttribute("data-error", "true");
        errBanner.hidden = false;
        if (onError) onError(text);
      };

      const refreshAllBtn = document.createElement("button");
      refreshAllBtn.type = "button";
      refreshAllBtn.className = "agy-provider-add-btn agy-provider-refresh-all-btn";
      refreshAllBtn.title = "Refresh all accounts and quotas";
      refreshAllBtn.innerHTML =
        "<svg viewBox=\"0 0 16 16\" width=\"12\" height=\"12\" aria-hidden=\"true\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5\"/><path d=\"M13.5 2.5v3h-3\"/></svg><span>Refresh all</span>";
      refreshAllBtn.addEventListener("click", async () => {
        if (refreshAllBtn.disabled) return;
        refreshAllBtn.disabled = true;
        refreshAllBtn.classList.add("is-spinning");
        reportError("");
        try {
          await refreshAllAccountsFromUi({ onMutate });
        } catch (err) {
          reportError(String(err?.message || err || "Failed to refresh accounts"));
        } finally {
          refreshAllBtn.classList.remove("is-spinning");
          refreshAllBtn.disabled = false;
        }
      });

      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "agy-provider-add-btn";
      addBtn.textContent = "+ Add";
      addBtn.addEventListener("click", () => {
        openAddAccountModal();
      });

      actions.appendChild(refreshAllBtn);
      actions.appendChild(addBtn);
      header.appendChild(actions);
      card.appendChild(header);

      const autoRow = document.createElement("div");
      autoRow.className = "agy-autoswitch-row";
      const autoCopy = document.createElement("div");
      autoCopy.className = "agy-autoswitch-copy";
      const autoTitle = document.createElement("div");
      autoTitle.className = "agy-autoswitch-title";
      autoTitle.textContent = "Auto-switch";
      const autoSub = document.createElement("div");
      autoSub.className = "agy-autoswitch-sub";
      autoSub.textContent =
        "On: when an account hits a limit, requests move to the next account with quota. Off: only the account you select is used, and a limit or suspension is reported instead of switching.";
      autoCopy.appendChild(autoTitle);
      autoCopy.appendChild(autoSub);
      autoRow.appendChild(autoCopy);
      autoRow.appendChild(buildAutoSwitchControl({ onMutate, onError: reportError }));
      card.appendChild(autoRow);
      card.appendChild(errBanner);

      const list = document.createElement("div");
      list.className = "agy-provider-list";
      renderAccountRows(list, { onMutate, onError: reportError, onClearError: () => reportError("") });
      card.appendChild(list);
      container.appendChild(card);
    }
  }

  function formatMinimaxQuotaPill(label, win) {
    if (!win || typeof win !== "object") return "";
    const pct =
      typeof win.remainingFraction === "number"
        ? `${Math.round(win.remainingFraction * 100)}% left`
        : `${win.remaining ?? 0}/${win.total ?? 0}`;
    const resetText = win.resetTime ? ` · reset ${new Date(win.resetTime).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
    return `${label}: ${pct}${resetText}`;
  }

  function getProfileTypeLabel(profile) {
    const m = String(profile?.authMethod || "").toLowerCase();
    if (m.startsWith("claude")) return "Claude Desktop";
    return "Antigravity";
  }

  function renderPoolList(container, opts = {}) {
    renderAccountRows(container, opts);
  }

  function normalizeProviderModels(res) {
    const rawList = Array.isArray(res) ? res : Array.isArray(res?.models) ? res.models : [];
    const out = [];
    const seen = new Set();
    for (const item of rawList) {
      if (typeof item === "string") {
        const id = item.trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, label: formatModelDisplayName(id) });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const id = String(item.id || item.value || item.name || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const label = formatModelDisplayName(item.label || item.displayName || item.name || id);
      out.push({
        id,
        label,
        thinkingEfforts: Array.isArray(item.thinkingEfforts)
          ? item.thinkingEfforts
              .map((effort) => (typeof effort === "string" ? effort : effort?.id))
              .filter((id) => typeof id === "string" && id.trim())
          : [],
      });
    }
    return out;
  }

  function populateDynamicModelSelect(selectEl, provider, preferredModel = "", opts = {}) {
    if (!selectEl) return Promise.resolve([]);
    const { keepSavedOption = false } = opts;
    const reqId = String((Number(selectEl.dataset.agyModelReqId || "0") || 0) + 1);
    selectEl.dataset.agyModelReqId = reqId;
    selectEl.innerHTML = "";
    const loadingOpt = document.createElement("option");
    loadingOpt.value = preferredModel || "";
    loadingOpt.textContent = "Loading models...";
    loadingOpt.disabled = true;
    loadingOpt.selected = true;
    selectEl.appendChild(loadingOpt);
    selectEl.disabled = true;

    const fetcher = window.agyAccountBridge?.listProviderModels;
    if (typeof fetcher !== "function") {
      selectEl.innerHTML = "";
      const fallbackOpt = document.createElement("option");
      fallbackOpt.value = keepSavedOption ? preferredModel || "" : "";
      fallbackOpt.textContent =
        keepSavedOption && preferredModel ? `${formatModelDisplayName(preferredModel)} (Sign in to refresh)` : "Sign in to fetch live models";
      selectEl.appendChild(fallbackOpt);
      selectEl.disabled = !keepSavedOption || !preferredModel;
      return Promise.resolve([]);
    }

    return Promise.resolve()
      .then(() => fetcher(provider))
      .then((res) => {
        if (selectEl.dataset.agyModelReqId !== reqId) return [];
        const models = normalizeProviderModels(res);
        selectEl.innerHTML = "";
        if (models.length === 0) {
          const emptyOpt = document.createElement("option");
          emptyOpt.value = keepSavedOption ? preferredModel || "" : "";
          emptyOpt.textContent =
            keepSavedOption && preferredModel ? `${formatModelDisplayName(preferredModel)} (Sign in to refresh)` : "Sign in to fetch live models";
          selectEl.appendChild(emptyOpt);
          selectEl.disabled = !keepSavedOption || !preferredModel;
          return [];
        }
        let matched = false;
        for (const m of models) {
          const opt = document.createElement("option");
          opt.value = m.id;
          opt.textContent = m.label;
          if (preferredModel && m.id === preferredModel) {
            opt.selected = true;
            matched = true;
          }
          selectEl.appendChild(opt);
        }
        if (!matched && selectEl.options.length > 0) {
          selectEl.options[0].selected = true;
        }
        selectEl.disabled = false;
        return models;
      })
      .catch(() => {
        if (selectEl.dataset.agyModelReqId !== reqId) return [];
        selectEl.innerHTML = "";
        const errOpt = document.createElement("option");
        errOpt.value = keepSavedOption ? preferredModel || "" : "";
        errOpt.textContent =
          keepSavedOption && preferredModel ? `${formatModelDisplayName(preferredModel)} (Sign in to refresh)` : "Sign in to fetch live models";
        selectEl.appendChild(errOpt);
        selectEl.disabled = !keepSavedOption || !preferredModel;
        return [];
      });
  }

  let activeAddAccountStopPoll = null;
  let activePendingOAuth = null;
  let activePendingOAuthUi = null;

  function stopPendingOAuthPoll(clearState = false) {
    if (activePendingOAuth?.timerId) {
      clearTimeout(activePendingOAuth.timerId);
      activePendingOAuth.timerId = null;
    }
    if (clearState) activePendingOAuth = null;
  }

  function schedulePendingOAuthPoll() {
    if (!activePendingOAuth) return;
    if (activePendingOAuth.timerId) {
      clearTimeout(activePendingOAuth.timerId);
      activePendingOAuth.timerId = null;
    }
    const flow = activePendingOAuth;
    flow.timerId = setTimeout(async () => {
      if (activePendingOAuth !== flow) return;
      flow.timerId = null;
      try {
        const st = await personaApiFetch(flow.statusPath);
        if (activePendingOAuth !== flow) return;
        if (st?.status === "pending") {
          schedulePendingOAuthPoll();
          return;
        }
        const ui = activePendingOAuthUi;
        if (ui) ui.codeBox.style.display = "none";
        if (st?.status === "success" || st?.status === "complete") {
          const msg = `${flow.label} account connected.`;
          activePendingOAuth = null;
          if (flow.kind === "minimax") {
            await refreshPersonaStateCache().catch(() => {});
          } else if (flow.kind === "freebuff") {
            await refreshProvidersStateCache().catch(() => {});
          } else if (flow.kind === "tokenmaxxing") {
            await refreshTokenmaxxingStateCache().catch(() => {});
          }
          if (accountsTabActive) renderAccountsViewContent(true);
          if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
          if (ui) {
            ui.showStatus(msg);
            setTimeout(() => { if (ui.isConnected()) ui.closeModal(); }, 500);
          }
        } else {
          const errMsg = st?.error || `${flow.label} sign-in ended (${st?.status || "unknown"}).`;
          activePendingOAuth = null;
          if (ui) ui.showStatus(errMsg, true);
        }
      } catch (err) {
        if (activePendingOAuth !== flow) return;
        schedulePendingOAuthPoll();
        if (activePendingOAuthUi) activePendingOAuthUi.showStatus(String(err?.message || err), true);
      }
    }, 2000);
  }

  function closeAddAccountModal() {
    activePendingOAuthUi = null;
    if (typeof activeAddAccountStopPoll === "function") {
      try { activeAddAccountStopPoll(); } catch {}
      activeAddAccountStopPoll = null;
    }
    const bd = document.getElementById(ADD_ACCOUNT_BACKDROP_ID);
    if (bd) bd.remove();
  }

  async function addAntigravityAccountFlow() {
    const bridge = window.agyAccountBridge;
    if (typeof bridge?.signInAntigravityGoogle === "function") {
      const res = await bridge.signInAntigravityGoogle();
      if (res?.status) latestStatus = res.status;
      else if (res && Array.isArray(res.profiles)) latestStatus = res;
      else if (typeof bridge?.getStatus === "function") latestStatus = await bridge.getStatus();
    } else {
      const name = `acct-${(latestStatus?.poolCount || 0) + 1}`;
      if (typeof bridge?.saveLocalProfile === "function") {
        const res = await bridge.saveLocalProfile(name);
        latestStatus = res?.status || res;
      }
      if (typeof bridge?.syncRemote === "function") {
        latestStatus = await bridge.syncRemote();
      }
    }
    usageFetchedAt = 0;
    void refreshUsage(true);
    scheduleDomScan();
  }

  function openAddAccountModal(initialType = "gemini") {
    syncThemeClass();
    closeAddAccountModal();

    let busy = false;
    let mmPollTimer = null;
    let stopGooglePoll = null;
    let stopChatGptPoll = null;
    let stopAiStudioOAuthPoll = null;
    let stopGeminiWebPoll = null;
    const stopPoll = () => {
      if (mmPollTimer) { clearTimeout(mmPollTimer); mmPollTimer = null; }
      if (typeof stopGooglePoll === "function") stopGooglePoll();
      if (typeof stopChatGptPoll === "function") stopChatGptPoll();
      if (typeof stopAiStudioOAuthPoll === "function") stopAiStudioOAuthPoll();
      if (typeof stopGeminiWebPoll === "function") stopGeminiWebPoll();
      activePendingOAuthUi = null;
    };
    activeAddAccountStopPoll = stopPoll;

    const bd = document.createElement("div");
    bd.id = ADD_ACCOUNT_BACKDROP_ID;
    bd.addEventListener("click", (ev) => {
      if (ev.target === bd) {
        stopPoll();
        closeAddAccountModal();
      }
    });

    const modal = document.createElement("div");
    modal.id = ADD_ACCOUNT_MODAL_ID;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Add Account");
    modal.style.maxWidth = "440px";

    const top = document.createElement("div");
    top.className = "agy-add-modal-top";
    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "agy-card-title";
    title.textContent = "Add Account";
    const subtitle = document.createElement("div");
    subtitle.className = "agy-card-sub";
    subtitle.textContent = "Sign in to Gemini, Claude, AI Studio, OpenCode, Freebuff, MiniMax, or Tokenmaxxing.";
    titleWrap.appendChild(title);
    titleWrap.appendChild(subtitle);
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "agy-add-modal-close";
    closeBtn.setAttribute("aria-label", "Close Add Account dialog");
    closeBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    closeBtn.addEventListener("click", () => {
      stopPoll();
      closeAddAccountModal();
    });
    top.appendChild(titleWrap);
    top.appendChild(closeBtn);
    modal.appendChild(top);

    const statusMsg = document.createElement("div");
    statusMsg.className = "agy-status-msg agy-add-acct-status";
    statusMsg.style.display = "none";
    const formatFriendlyAuthStatus = (raw) =>
      String(raw || "")
        .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, "")
        .replace(/^Error:\s*/i, "")
        .trim();
    const showStatus = (msg, isErr = false) => {
      const cleaned = formatFriendlyAuthStatus(msg);
      statusMsg.style.display = cleaned ? "block" : "none";
      statusMsg.setAttribute("data-error", isErr ? "1" : "0");
      statusMsg.textContent = cleaned;
    };

    const TOKENMAXXING_LOGO_SVG =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/></svg>';

    const buildOAuthProviderButton = (label, logoSvg, isPrimary = false) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `${isPrimary ? "agy-btn-primary" : "agy-btn-secondary"} agy-oauth-btn`;
      const iconEl = document.createElement("span");
      iconEl.className = "agy-oauth-btn-icon";
      iconEl.setAttribute("aria-hidden", "true");
      iconEl.innerHTML = typeof uniqueLogoSvg === "function" ? uniqueLogoSvg(logoSvg) : logoSvg;
      const lblEl = document.createElement("span");
      lblEl.className = "agy-oauth-btn-label";
      lblEl.textContent = label;
      const chevEl = document.createElement("span");
      chevEl.className = "agy-oauth-btn-chev";
      chevEl.setAttribute("aria-hidden", "true");
      chevEl.innerHTML = typeof RIGHT_CHEVRON_SVG === "string" ? RIGHT_CHEVRON_SVG : "";
      btn.appendChild(iconEl);
      btn.appendChild(lblEl);
      btn.appendChild(chevEl);
      return btn;
    };

    const btnCol = document.createElement("div");
    btnCol.className = "agy-oauth-btn-col";

    const geminiBtn = buildOAuthProviderButton("Sign in with Gemini", GEMINI_LOGO_SVG, true);
    const googlePanel = document.createElement("div");
    googlePanel.style.display = "none";
    googlePanel.style.flexDirection = "column";
    googlePanel.style.gap = "8px";
    googlePanel.style.marginTop = "10px";

    const googleOpenLink = document.createElement("a");
    googleOpenLink.target = "_blank";
    googleOpenLink.rel = "noopener noreferrer";
    googleOpenLink.className = "agy-btn-secondary";
    googleOpenLink.style.textAlign = "center";
    googleOpenLink.style.textDecoration = "none";
    googleOpenLink.style.padding = "8px 12px";
    googleOpenLink.textContent = "Open Google Sign-In";

    const googleCallbackInput = document.createElement("input");
    googleCallbackInput.type = "text";
    googleCallbackInput.className = "agy-input";
    googleCallbackInput.placeholder = "Paste callback URL (if redirect fails on remote host)";

    const googleCompleteBtn = document.createElement("button");
    googleCompleteBtn.type = "button";
    googleCompleteBtn.className = "agy-btn-primary";
    googleCompleteBtn.textContent = "Complete Sign-In";

    googlePanel.appendChild(googleOpenLink);
    googlePanel.appendChild(googleCallbackInput);
    googlePanel.appendChild(googleCompleteBtn);

    let activeGoogleSessionId = "";
    let activeGooglePollStartedAt = 0;
    let googlePollTimer = null;
    stopGooglePoll = () => {
      if (googlePollTimer) {
        clearInterval(googlePollTimer);
        googlePollTimer = null;
      }
      activeGooglePollStartedAt = 0;
    };

    const finishGoogleSignIn = async () => {
      stopGooglePoll();
      googlePanel.style.display = "none";
      if (typeof refreshStatus === "function") {
        await refreshStatus().catch(() => {});
      }
      usageFetchedAt = 0;
      void refreshUsage(true);
      scheduleDomScan();
      if (accountsTabActive) renderAccountsViewContent(true);
      stopPoll();
      closeAddAccountModal();
    };

    googleCompleteBtn.addEventListener("click", async () => {
      const callbackUrl = googleCallbackInput.value.trim();
      if (!callbackUrl) return;
      googleCompleteBtn.disabled = true;
      showStatus("Completing Google sign-in...");
      try {
        await personaApiFetch("/_agy/providers/google/accounts/login-complete", {
          method: "POST",
          body: { sessionId: activeGoogleSessionId, callbackUrl },
        });
        await finishGoogleSignIn();
      } catch (err) {
        showStatus(String(err?.message || err), true);
      } finally {
        googleCompleteBtn.disabled = false;
      }
    });

    geminiBtn.addEventListener("click", async () => {
      busy = true;
      geminiBtn.disabled = true;
      showStatus("Opening Gemini sign-in...");
      try {
        if (typeof window.agyAccountBridge?.signInAntigravityGoogle === "function") {
          latestStatus = await window.agyAccountBridge.signInAntigravityGoogle();
          await finishGoogleSignIn();
        } else if (typeof window.agyAccountBridge?.saveLocalProfile === "function") {
          const label = `acct-${(latestStatus?.poolCount || 0) + 1}`;
          latestStatus = await window.agyAccountBridge.saveLocalProfile(label);
          await finishGoogleSignIn();
        } else {
          const started = await personaApiFetch("/_agy/providers/google/accounts/login-start", { method: "POST" });
          if (!started?.authUrl) {
            throw new Error(started?.error || "Could not start Google OAuth sign-in.");
          }
          activeGoogleSessionId = String(started.sessionId || "");
          googleOpenLink.href = started.authUrl;
          googlePanel.style.display = "flex";
          try {
            const openExt =
              typeof window.agyAccountBridge?.openExternal === "function"
                ? window.agyAccountBridge.openExternal
                : typeof window.electronNative?.openExternal === "function"
                  ? window.electronNative.openExternal
                  : null;
            if (openExt) {
              void Promise.resolve(openExt(started.authUrl)).catch(() => {});
            } else {
              window.open(started.authUrl, "_blank");
            }
          } catch {}
          showStatus("Finish signing in with Google in your browser. If the redirect cannot reach this host, paste the callback URL below.");
          stopGooglePoll();
          activeGooglePollStartedAt = Date.now();
          googlePollTimer = setInterval(async () => {
            if (!activeGoogleSessionId) return;
            if (Date.now() - activeGooglePollStartedAt > 10 * 60_000) {
              stopGooglePoll();
              showStatus("Google sign-in timed out. Click Sign in with Google to try again.", true);
              return;
            }
            try {
              const polled = await personaApiFetch("/_agy/providers/google/accounts/login-poll", {
                method: "POST",
                body: { sessionId: activeGoogleSessionId },
              });
              if (polled?.status === "complete") {
                if (polled.accountStatus) latestStatus = polled.accountStatus;
                await finishGoogleSignIn();
              } else if (polled?.status === "error") {
                stopGooglePoll();
                showStatus(polled.error || "Google sign-in failed.", true);
              }
            } catch {}
          }, 1500);
        }
      } catch (err) {
        showStatus(String(err?.message || err), true);
      } finally {
        busy = false;
        geminiBtn.disabled = false;
      }
    });

    const mmWrap = document.createElement("div");
    mmWrap.style.display = "flex";
    mmWrap.style.gap = "6px";

    const regionRow = document.createElement("div");
    regionRow.style.display = "none";
    regionRow.style.alignItems = "center";
    regionRow.style.gap = "8px";
    regionRow.style.marginTop = "10px";
    const regionLbl = document.createElement("span");
    regionLbl.style.fontSize = "var(--text-sm, 12px)";
    regionLbl.style.opacity = "0.75";
    regionLbl.textContent = "MiniMax region:";
    const regionSel = document.createElement("select");
    regionSel.style.fontSize = "var(--text-sm, 12px)";
    regionSel.style.padding = "5px 8px";
    regionSel.style.borderRadius = "8px";
    regionSel.style.border = "1px solid var(--agy-m3-border, rgba(128,128,140,0.28))";
    regionSel.style.background = "var(--agy-m3-input-bg, #28292d)";
    regionSel.style.color = "var(--agy-m3-text, inherit)";
    const oEn = document.createElement("option");
    oEn.value = "en";
    oEn.textContent = "Global";
    const oCn = document.createElement("option");
    oCn.value = "cn";
    oCn.textContent = "China";
    regionSel.appendChild(oEn);
    regionSel.appendChild(oCn);
    regionRow.appendChild(regionLbl);
    regionRow.appendChild(regionSel);

    const claudeBtn = buildOAuthProviderButton("Sign in with Claude", CLAUDE_LOGO_SVG, false);
    const aistudioBtn = buildOAuthProviderButton("Sign in with AI Studio", GEMINI_LOGO_SVG, false);
    const geminiWebBtn = buildOAuthProviderButton("Sign in with Gemini Web", GEMINI_LOGO_SVG, false);
    const chatgptBtn = buildOAuthProviderButton("Sign in with ChatGPT Web", OPENAI_LOGO_SVG, false);
    const opencodeBtn = buildOAuthProviderButton("Sign in with OpenCode", OPENCODE_LOGO_SVG, false);
    const freebuffBtn = buildOAuthProviderButton("Sign in with Freebuff", FREEBUFF_LOGO_SVG, false);
    const minimaxBtn = buildOAuthProviderButton("Sign in with MiniMax", MINIMAX_LOGO_SVG, false);
    const tokenmaxxingBtn = buildOAuthProviderButton("Sign in with Tokenmaxxing", TOKENMAXXING_LOGO_SVG, false);

    const claudePanel = document.createElement("div");
    claudePanel.style.display = "none";
    claudePanel.style.flexDirection = "column";
    claudePanel.style.gap = "8px";
    claudePanel.style.marginTop = "10px";
    const claudeImportBtn = document.createElement("button");
    claudeImportBtn.type = "button";
    claudeImportBtn.className = "agy-btn-secondary";
    claudeImportBtn.style.width = "100%";
    claudeImportBtn.style.fontSize = "var(--text-sm, 12px)";
    claudeImportBtn.textContent = "Import ~/.claude/.credentials.json";
    const claudeKeyRow = document.createElement("div");
    claudeKeyRow.style.display = "flex";
    claudeKeyRow.style.gap = "6px";
    const claudeKeyLabel = document.createElement("input");
    claudeKeyLabel.type = "text";
    claudeKeyLabel.placeholder = "Label";
    claudeKeyLabel.style.width = "100px";
    const claudeKeyInput = document.createElement("input");
    claudeKeyInput.type = "password";
    claudeKeyInput.placeholder = "sk-ant-...";
    claudeKeyInput.style.flex = "1";
    const claudeKeySaveBtn = document.createElement("button");
    claudeKeySaveBtn.type = "button";
    claudeKeySaveBtn.className = "agy-btn-secondary";
    claudeKeySaveBtn.textContent = "Add";
    claudeKeyRow.appendChild(claudeKeyLabel);
    claudeKeyRow.appendChild(claudeKeyInput);
    claudeKeyRow.appendChild(claudeKeySaveBtn);
    claudePanel.appendChild(claudeImportBtn);
    claudePanel.appendChild(claudeKeyRow);

    const aistudioPanel = document.createElement("div");
    aistudioPanel.style.display = "none";
    aistudioPanel.style.flexDirection = "column";
    aistudioPanel.style.gap = "8px";
    aistudioPanel.style.marginTop = "10px";
    const aisLoginBtn = document.createElement("button");
    aisLoginBtn.type = "button";
    aisLoginBtn.className = "agy-btn-primary";
    aisLoginBtn.style.width = "100%";
    aisLoginBtn.style.fontSize = "var(--text-sm, 12px)";
    aisLoginBtn.textContent = "Sign in with Google";
    const aisOAuthHint = document.createElement("div");
    aisOAuthHint.style.fontSize = "var(--text-xs, 11px)";
    aisOAuthHint.style.opacity = "0.78";
    aisOAuthHint.textContent =
      "Signs in through aistudio.google.com in your browser and connects to alkalimakersuite-pa.clients6.google.com using your Google session cookies (no custom GCP project or API key required).";
    const aisCancelBtn = document.createElement("button");
    aisCancelBtn.type = "button";
    aisCancelBtn.className = "agy-btn-secondary";
    aisCancelBtn.style.width = "100%";
    aisCancelBtn.style.fontSize = "var(--text-sm, 12px)";
    aisCancelBtn.textContent = "Cancel";
    aistudioPanel.appendChild(aisLoginBtn);
    aistudioPanel.appendChild(aisOAuthHint);
    aistudioPanel.appendChild(aisCancelBtn);

    const geminiWebPanel = document.createElement("div");
    geminiWebPanel.style.display = "none";
    geminiWebPanel.style.flexDirection = "column";
    geminiWebPanel.style.gap = "8px";
    geminiWebPanel.style.marginTop = "10px";
    const gwLoginBtn = document.createElement("button");
    gwLoginBtn.type = "button";
    gwLoginBtn.className = "agy-btn-primary agy-geminiweb-login-btn";
    gwLoginBtn.style.width = "100%";
    gwLoginBtn.style.fontSize = "var(--text-sm, 12px)";
    gwLoginBtn.textContent = "Sign in with Gemini Web";
    const gwVisibleLoginBtn = document.createElement("button");
    gwVisibleLoginBtn.type = "button";
    gwVisibleLoginBtn.className = "agy-btn-secondary";
    gwVisibleLoginBtn.style.width = "100%";
    gwVisibleLoginBtn.style.fontSize = "var(--text-sm, 12px)";
    gwVisibleLoginBtn.textContent = "Open Visible Browser Window";
    const gwImportBtn = document.createElement("button");
    gwImportBtn.type = "button";
    gwImportBtn.className = "agy-btn-secondary";
    gwImportBtn.style.width = "100%";
    gwImportBtn.style.fontSize = "var(--text-sm, 12px)";
    gwImportBtn.textContent = "Import from Browser Session";
    const gwHint = document.createElement("div");
    gwHint.style.fontSize = "var(--text-xs, 11px)";
    gwHint.style.opacity = "0.78";
    gwHint.textContent =
      "Runs a persistent headless browser session for gemini.google.com by default. Click Open Visible Browser Window to sign in with Google interactively.";
    const gwCancelBtn = document.createElement("button");
    gwCancelBtn.type = "button";
    gwCancelBtn.className = "agy-btn-secondary";
    gwCancelBtn.style.width = "100%";
    gwCancelBtn.style.fontSize = "var(--text-sm, 12px)";
    gwCancelBtn.textContent = "Cancel";
    geminiWebPanel.appendChild(gwLoginBtn);
    geminiWebPanel.appendChild(gwVisibleLoginBtn);
    geminiWebPanel.appendChild(gwImportBtn);
    geminiWebPanel.appendChild(gwHint);
    geminiWebPanel.appendChild(gwCancelBtn);

    const opencodePanel = document.createElement("div");
    opencodePanel.style.display = "none";
    opencodePanel.style.flexDirection = "column";
    opencodePanel.style.gap = "8px";
    opencodePanel.style.marginTop = "10px";
    const ocLoginBtn = document.createElement("button");
    ocLoginBtn.type = "button";
    ocLoginBtn.className = "agy-btn-primary";
    ocLoginBtn.style.width = "100%";
    ocLoginBtn.style.fontSize = "var(--text-sm, 12px)";
    ocLoginBtn.textContent = "Open OpenCode Sign-In";
    const ocImportBtn = document.createElement("button");
    ocImportBtn.type = "button";
    ocImportBtn.className = "agy-btn-secondary";
    ocImportBtn.style.width = "100%";
    ocImportBtn.style.fontSize = "var(--text-sm, 12px)";
    ocImportBtn.textContent = "Import OpenCode auth";
    const ocKeyDetails = document.createElement("details");
    ocKeyDetails.style.fontSize = "var(--text-sm, 12px)";
    const ocKeySummary = document.createElement("summary");
    ocKeySummary.style.cursor = "pointer";
    ocKeySummary.textContent = "Or add OpenCode API Key";
    ocKeyDetails.appendChild(ocKeySummary);
    const ocKeyRow = document.createElement("div");
    ocKeyRow.style.display = "flex";
    ocKeyRow.style.gap = "6px";
    ocKeyRow.style.marginTop = "6px";
    const ocKeyLabel = document.createElement("input");
    ocKeyLabel.type = "text";
    ocKeyLabel.placeholder = "Label";
    ocKeyLabel.style.width = "100px";
    const ocKeyInput = document.createElement("input");
    ocKeyInput.type = "password";
    ocKeyInput.placeholder = "OpenCode API key";
    ocKeyInput.style.flex = "1";
    const ocKeySaveBtn = document.createElement("button");
    ocKeySaveBtn.type = "button";
    ocKeySaveBtn.className = "agy-btn-secondary";
    ocKeySaveBtn.textContent = "Add";
    ocKeyRow.appendChild(ocKeyLabel);
    ocKeyRow.appendChild(ocKeyInput);
    ocKeyRow.appendChild(ocKeySaveBtn);
    ocKeyDetails.appendChild(ocKeyRow);
    opencodePanel.appendChild(ocLoginBtn);
    opencodePanel.appendChild(ocImportBtn);
    opencodePanel.appendChild(ocKeyDetails);

    const chatgptPanel = document.createElement("div");
    chatgptPanel.style.display = "none";
    chatgptPanel.style.flexDirection = "column";
    chatgptPanel.style.gap = "8px";
    chatgptPanel.style.marginTop = "10px";
    const cgLoginBtn = document.createElement("button");
    cgLoginBtn.type = "button";
    cgLoginBtn.className = "agy-btn-primary agy-geminiweb-login-btn";
    cgLoginBtn.style.width = "100%";
    cgLoginBtn.style.fontSize = "var(--text-sm, 12px)";
    cgLoginBtn.textContent = "Sign in with ChatGPT Web";
    const cgVisibleLoginBtn = document.createElement("button");
    cgVisibleLoginBtn.type = "button";
    cgVisibleLoginBtn.className = "agy-btn-secondary";
    cgVisibleLoginBtn.style.width = "100%";
    cgVisibleLoginBtn.style.fontSize = "var(--text-sm, 12px)";
    cgVisibleLoginBtn.textContent = "Open Visible Browser Window";
    const cgImportBtn = document.createElement("button");
    cgImportBtn.type = "button";
    cgImportBtn.className = "agy-btn-secondary";
    cgImportBtn.style.width = "100%";
    cgImportBtn.style.fontSize = "var(--text-sm, 12px)";
    cgImportBtn.textContent = "Import from Browser Session";
    const cgHint = document.createElement("div");
    cgHint.style.fontSize = "var(--text-xs, 11px)";
    cgHint.style.opacity = "0.78";
    cgHint.textContent =
      "Runs a persistent headless browser session for chatgpt.com by default. Click Open Visible Browser Window to sign in interactively.";
    const cgCancelBtn = document.createElement("button");
    cgCancelBtn.type = "button";
    cgCancelBtn.className = "agy-btn-secondary";
    cgCancelBtn.style.width = "100%";
    cgCancelBtn.style.fontSize = "var(--text-sm, 12px)";
    cgCancelBtn.textContent = "Cancel";
    const cgSessionDetails = document.createElement("details");
    cgSessionDetails.style.fontSize = "var(--text-sm, 12px)";
    const cgSessionSummary = document.createElement("summary");
    cgSessionSummary.style.cursor = "pointer";
    cgSessionSummary.textContent = "Fallback: Sync from Chat-on-Steroids or paste session";
    cgSessionDetails.appendChild(cgSessionSummary);
    const cgSyncBtn = document.createElement("button");
    cgSyncBtn.type = "button";
    cgSyncBtn.className = "agy-btn-secondary";
    cgSyncBtn.style.width = "100%";
    cgSyncBtn.style.marginTop = "6px";
    cgSyncBtn.style.fontSize = "var(--text-sm, 12px)";
    cgSyncBtn.textContent = "Sync from Chat-on-Steroids";
    const cgKeyRow = document.createElement("div");
    cgKeyRow.style.display = "flex";
    cgKeyRow.style.gap = "6px";
    cgKeyRow.style.marginTop = "6px";
    const cgLabel = document.createElement("input");
    cgLabel.type = "text";
    cgLabel.placeholder = "Label";
    cgLabel.style.width = "90px";
    const cgTokenInput = document.createElement("input");
    cgTokenInput.type = "password";
    cgTokenInput.placeholder = "Access token or cookie";
    cgTokenInput.style.flex = "1";
    const cgSaveBtn = document.createElement("button");
    cgSaveBtn.type = "button";
    cgSaveBtn.className = "agy-btn-secondary";
    cgSaveBtn.textContent = "Add";
    cgKeyRow.appendChild(cgLabel);
    cgKeyRow.appendChild(cgTokenInput);
    cgKeyRow.appendChild(cgSaveBtn);
    cgSessionDetails.appendChild(cgSyncBtn);
    cgSessionDetails.appendChild(cgKeyRow);
    chatgptPanel.appendChild(cgLoginBtn);
    chatgptPanel.appendChild(cgVisibleLoginBtn);
    chatgptPanel.appendChild(cgImportBtn);
    chatgptPanel.appendChild(cgHint);
    chatgptPanel.appendChild(cgCancelBtn);
    chatgptPanel.appendChild(cgSessionDetails);

    btnCol.appendChild(geminiBtn);
    btnCol.appendChild(claudeBtn);
    btnCol.appendChild(aistudioBtn);
    btnCol.appendChild(geminiWebBtn);
    btnCol.appendChild(chatgptBtn);
    btnCol.appendChild(opencodeBtn);
    btnCol.appendChild(freebuffBtn);
    btnCol.appendChild(minimaxBtn);
    btnCol.appendChild(tokenmaxxingBtn);
    modal.appendChild(btnCol);
    modal.appendChild(claudePanel);
    modal.appendChild(aistudioPanel);
    modal.appendChild(geminiWebPanel);
    modal.appendChild(googlePanel);
    modal.appendChild(chatgptPanel);
    modal.appendChild(opencodePanel);

    const freebuffPanel = document.createElement("div");
    freebuffPanel.style.display = "none";
    freebuffPanel.style.flexDirection = "column";
    freebuffPanel.style.gap = "8px";
    freebuffPanel.style.marginTop = "10px";
    const fbImportBtn = document.createElement("button");
    fbImportBtn.type = "button";
    fbImportBtn.className = "agy-btn-secondary";
    fbImportBtn.style.width = "100%";
    fbImportBtn.style.fontSize = "var(--text-sm, 12px)";
    fbImportBtn.textContent = "Import ~/.config/manicode/credentials.json";
    const fbKeyRow = document.createElement("div");
    fbKeyRow.style.display = "flex";
    fbKeyRow.style.gap = "6px";
    const fbKeyLabel = document.createElement("input");
    fbKeyLabel.type = "text";
    fbKeyLabel.placeholder = "Label";
    fbKeyLabel.style.width = "100px";
    const fbKeyInput = document.createElement("input");
    fbKeyInput.type = "password";
    fbKeyInput.placeholder = "Codebuff / Freebuff token";
    fbKeyInput.style.flex = "1";
    const fbKeySaveBtn = document.createElement("button");
    fbKeySaveBtn.type = "button";
    fbKeySaveBtn.className = "agy-btn-secondary";
    fbKeySaveBtn.textContent = "Save";
    fbKeyRow.appendChild(fbKeyLabel);
    fbKeyRow.appendChild(fbKeyInput);
    fbKeyRow.appendChild(fbKeySaveBtn);
    const fbOpenLink = document.createElement("a");
    fbOpenLink.href = "https://codebuff.com/profile?tab=api-keys";
    fbOpenLink.target = "_blank";
    fbOpenLink.rel = "noopener noreferrer";
    fbOpenLink.style.fontSize = "var(--text-xs, 11px)";
    fbOpenLink.style.textDecoration = "underline";
    fbOpenLink.textContent = "Get a Freebuff / Codebuff token";
    freebuffPanel.appendChild(fbImportBtn);
    freebuffPanel.appendChild(fbKeyRow);
    freebuffPanel.appendChild(fbOpenLink);
    modal.appendChild(freebuffPanel);

    modal.appendChild(regionRow);

    const codeBox = document.createElement("div");
    codeBox.style.display = "none";
    codeBox.style.marginTop = "12px";
    codeBox.style.padding = "10px 12px";
    codeBox.style.borderRadius = "8px";
    codeBox.style.border = "1px solid var(--agy-m3-border, rgba(128,128,140,0.28))";
    codeBox.style.flexDirection = "column";
    codeBox.style.gap = "8px";

    const codeTop = document.createElement("div");
    codeTop.style.display = "flex";
    codeTop.style.alignItems = "center";
    codeTop.style.gap = "8px";
    codeTop.style.flexWrap = "wrap";
    const codeText = document.createElement("code");
    codeText.style.fontSize = "var(--text-lg, 16px)";
    codeText.style.fontWeight = "700";
    codeText.style.letterSpacing = "0.08em";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "agy-btn-secondary";
    copyBtn.style.fontSize = "var(--text-xs, 11px)";
    copyBtn.textContent = "Copy Code";
    const openLink = document.createElement("a");
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";
    openLink.style.fontSize = "var(--text-sm, 12px)";
    openLink.style.textDecoration = "underline";
    openLink.textContent = "Open Sign-In Page";
    const cancelMmBtn = document.createElement("button");
    cancelMmBtn.type = "button";
    cancelMmBtn.className = "agy-btn-secondary";
    cancelMmBtn.style.fontSize = "var(--text-xs, 11px)";
    cancelMmBtn.textContent = "Cancel";
    codeTop.appendChild(codeText);
    codeTop.appendChild(copyBtn);
    codeTop.appendChild(openLink);
    codeTop.appendChild(cancelMmBtn);
    codeBox.appendChild(codeTop);
    modal.appendChild(codeBox);

    const keyDetails = document.createElement("details");
    keyDetails.style.display = "none";
    keyDetails.style.marginTop = "10px";
    keyDetails.style.fontSize = "var(--text-sm, 12px)";
    const keySummary = document.createElement("summary");
    keySummary.style.cursor = "pointer";
    keySummary.textContent = "Or add MiniMax API Key";
    keyDetails.appendChild(keySummary);
    const keyRow = document.createElement("div");
    keyRow.style.display = "flex";
    keyRow.style.gap = "6px";
    keyRow.style.marginTop = "6px";
    const keyLabel = document.createElement("input");
    keyLabel.type = "text";
    keyLabel.placeholder = "Label";
    keyLabel.style.width = "100px";
    const keyInput = document.createElement("input");
    keyInput.type = "password";
    keyInput.placeholder = "MiniMax API key";
    keyInput.style.flex = "1";
    const keySaveBtn = document.createElement("button");
    keySaveBtn.type = "button";
    keySaveBtn.className = "agy-btn-secondary";
    keySaveBtn.textContent = "Add";
    keyRow.appendChild(keyLabel);
    keyRow.appendChild(keyInput);
    keyRow.appendChild(keySaveBtn);
    keyDetails.appendChild(keyRow);
    modal.appendChild(keyDetails);
    modal.appendChild(statusMsg);

    let activeDeviceFlow = "minimax";
    let deviceLoginStarting = false;

    const renderPendingOAuthUi = (flow) => {
      if (!flow) return;
      activeDeviceFlow = flow.kind;
      const userCode = String(flow.userCode || "").trim();
      const verifyUrl = String(flow.verifyUrl || "").trim();
      codeText.textContent = userCode;
      codeText.style.display = userCode ? "" : "none";
      copyBtn.style.display = userCode ? "" : "none";
      openLink.href = verifyUrl;
      codeBox.style.display = "flex";
      copyBtn.onclick = () => {
        try {
          navigator.clipboard.writeText(userCode);
          copyBtn.textContent = "Copied";
          setTimeout(() => { copyBtn.textContent = "Copy Code"; }, 1200);
        } catch {}
      };
      showStatus(
        userCode
          ? `Approve ${flow.label} sign-in in the browser with the code above.`
          : `Complete ${flow.label} sign-in in the browser.`
      );
    };

    activePendingOAuthUi = {
      codeBox,
      showStatus,
      isConnected: () => bd.isConnected,
      closeModal: closeAddAccountModal,
    };
    if (activePendingOAuth) {
      renderPendingOAuthUi(activePendingOAuth);
      if (!activePendingOAuth.timerId) schedulePendingOAuthPoll();
    }

    const startDeviceLogin = async (kind, startPath, body, label) => {
      if (deviceLoginStarting) return;
      deviceLoginStarting = true;
      activeDeviceFlow = kind;
      showStatus(`Starting ${label} sign-in...`);
      try {
        const st = await personaApiFetch(startPath, { method: "POST", body });
        const userCode = String(st?.userCode || "").trim();
        const verifyUrl = String(st?.verificationUriComplete || st?.verificationUri || "").trim();
        if (!userCode && !verifyUrl) {
          throw new Error(st?.error || "Did not receive a sign-in URL or code from proxy.");
        }
        const statusPath =
          kind === "tokenmaxxing"
            ? "/_agy/tokenmaxxing/login/status"
            : kind === "freebuff"
              ? "/_agy/providers/freebuff/accounts/login-status"
              : "/_agy/persona/minimax/login/status";
        const cancelPath =
          kind === "tokenmaxxing"
            ? "/_agy/tokenmaxxing/login/cancel"
            : kind === "freebuff"
              ? "/_agy/providers/freebuff/accounts/login-cancel"
              : "/_agy/persona/minimax/login/cancel";
        stopPendingOAuthPoll(true);
        activePendingOAuth = {
          kind,
          label,
          userCode,
          verifyUrl,
          statusPath,
          cancelPath,
          timerId: null,
        };
        renderPendingOAuthUi(activePendingOAuth);
        if (verifyUrl) {
          setTimeout(() => {
            const openExt =
              typeof window.agyAccountBridge?.openExternal === "function"
                ? window.agyAccountBridge.openExternal
                : typeof window.electronNative?.openExternal === "function"
                  ? window.electronNative.openExternal
                  : null;
            if (openExt) {
              Promise.resolve(openExt(verifyUrl)).catch(() => {
                try { window.open(verifyUrl, "_blank", "noopener,noreferrer"); } catch {}
              });
            } else {
              try { window.open(verifyUrl, "_blank", "noopener,noreferrer"); } catch {}
            }
          }, 0);
        }
        schedulePendingOAuthPoll();
      } catch (err) {
        showStatus(`${label} sign-in failed: ${err.message}`, true);
      } finally {
        deviceLoginStarting = false;
      }
    };

    const collapseProviderPanels = () => {
      claudePanel.style.display = "none";
      aistudioPanel.style.display = "none";
      geminiWebPanel.style.display = "none";
      chatgptPanel.style.display = "none";
      opencodePanel.style.display = "none";
      freebuffPanel.style.display = "none";
      regionRow.style.display = "none";
      keyDetails.style.display = "none";
    };

    let cgPollTimer = null;
    let cgLoginSession = null;
    const setChatGptBusy = (active) => {
      cgLoginBtn.disabled = Boolean(active);
      cgLoginBtn.classList.toggle("is-busy", Boolean(active));
      cgLoginBtn.innerHTML = active
        ? '<span class="agy-geminiweb-spinner" aria-hidden="true"></span><span>Waiting for ChatGPT Web sign-in...</span>'
        : "Sign in with ChatGPT Web";
    };
    stopChatGptPoll = () => {
      if (cgPollTimer) {
        clearInterval(cgPollTimer);
        cgPollTimer = null;
      }
      cgLoginSession = null;
      setChatGptBusy(false);
    };

    const launchChatGptBrowserFlow = async ({ headless = true } = {}) => {
      if (busy) return;
      stopChatGptPoll();
      busy = true;
      setChatGptBusy(true);
      showStatus(
        headless
          ? "Starting headless ChatGPT Web session (chatgpt.com)..."
          : "Opening visible browser window for ChatGPT Web (chatgpt.com)..."
      );
      let instructions =
        "Sign in to ChatGPT at chatgpt.com in the browser window. Antigravity will capture your session automatically.";
      let isBrowserSession = false;
      let cgState = "";
      let cgSessionId = "";
      try {
        const res = await personaApiFetch("/_agy/providers/chatgpt/accounts/login-start", {
          method: "POST",
          body: { headless: Boolean(headless) },
        });
        if (res?.instructions || res?.message) instructions = String(res.instructions || res.message);
        if (res?.mode === "browser_session" && res?.state) {
          isBrowserSession = true;
          cgState = String(res.state);
          cgSessionId = String(res.sessionId || "");
        }
      } catch (err) {
        instructions = String(
          err?.message || "Could not start ChatGPT Web browser sign-in. Open https://chatgpt.com/ and sign in."
        );
      } finally {
        busy = false;
      }
      if (!isBrowserSession) {
        setChatGptBusy(false);
        showStatus(instructions, true);
        return;
      }
      showStatus(instructions);
      cgLoginSession = { state: cgState, sessionId: cgSessionId, startedAt: Date.now() };
      cgPollTimer = setInterval(async () => {
        if (!cgLoginSession) {
          stopChatGptPoll();
          return;
        }
        if (Date.now() - cgLoginSession.startedAt > 10 * 60_000) {
          stopChatGptPoll();
          showStatus("ChatGPT Web sign-in timed out. Click Open Visible Browser Window to try again.", true);
          return;
        }
        try {
          const polled = await personaApiFetch("/_agy/providers/chatgpt/accounts/login-poll", {
            method: "POST",
            body: { state: cgLoginSession.state, sessionId: cgLoginSession.sessionId },
          });
          if (polled?.status === "complete") {
            stopChatGptPoll();
            chatgptPanel.style.display = "none";
            showStatus(`ChatGPT Web connected${polled?.email ? ` (${polled.email})` : ""}.`);
            await personaApiFetch("/_agy/providers/chatgpt/models", { method: "POST" }).catch(() => {});
            await refreshProvidersStateCache();
            if (accountsTabActive) renderAccountsViewContent(true);
            if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
            if (typeof enhanceOpenModelDropdown === "function") enhanceOpenModelDropdown(true);
          } else if (polled?.status === "error" || polled?.status === "expired" || polled?.status === "cancelled") {
            stopChatGptPoll();
            showStatus(polled?.error || "ChatGPT Web sign-in cancelled.", polled?.status === "error");
          }
        } catch {}
      }, 2000);
    };

    chatgptBtn.addEventListener("click", () => {
      const open = chatgptPanel.style.display === "flex";
      collapseProviderPanels();
      if (!open) {
        chatgptPanel.style.display = "flex";
        void launchChatGptBrowserFlow({ headless: true });
      } else {
        stopChatGptPoll();
        showStatus("");
      }
    });

    cgLoginBtn.addEventListener("click", () => {
      void launchChatGptBrowserFlow({ headless: true });
    });

    cgVisibleLoginBtn.addEventListener("click", () => {
      void launchChatGptBrowserFlow({ headless: false });
    });

    cgImportBtn.addEventListener("click", async () => {
      showStatus("Importing ChatGPT Web browser session...");
      try {
        const res = await personaApiFetch("/_agy/providers/chatgpt/accounts/import-session", { method: "POST" });
        stopChatGptPoll();
        chatgptPanel.style.display = "none";
        showStatus(`ChatGPT Web connected${res?.email ? ` (${res.email})` : ""}.`);
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
        if (typeof enhanceOpenModelDropdown === "function") enhanceOpenModelDropdown(true);
      } catch (err) {
        showStatus(`ChatGPT Web import failed: ${String(err?.message || err)}`, true);
      }
    });

    cgCancelBtn.addEventListener("click", () => {
      const activeSession = cgLoginSession;
      stopChatGptPoll();
      if (activeSession) {
        void personaApiFetch("/_agy/providers/chatgpt/accounts/login-cancel", {
          method: "POST",
          body: { state: activeSession.state, sessionId: activeSession.sessionId },
        }).catch(() => {});
      }
      busy = false;
      chatgptPanel.style.display = "none";
      showStatus("Cancelled.");
    });

    cgSyncBtn.addEventListener("click", async () => {
      showStatus("Syncing accounts from Chat-on-Steroids...");
      try {
        await personaApiFetch("/_agy/providers/chatgpt/accounts/sync-cos", { method: "POST" });
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        stopPoll();
        closeAddAccountModal();
      } catch (err) {
        showStatus(`COS sync failed: ${String(err?.message || err)}`, true);
      }
    });

    cgSaveBtn.addEventListener("click", async () => {
      const raw = cgTokenInput.value.trim();
      if (!raw) return;
      const isCookie = raw.includes("=") && raw.includes(";");
      try {
        await personaApiFetch("/_agy/providers/chatgpt/accounts/add-session", {
          method: "POST",
          body: {
            label: cgLabel.value.trim(),
            accessToken: isCookie ? "" : raw,
            cookieHeader: isCookie ? raw : "",
          },
        });
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        stopPoll();
        closeAddAccountModal();
      } catch (err) {
        showStatus(String(err?.message || err), true);
      }
    });

    opencodeBtn.addEventListener("click", () => {
      const open = opencodePanel.style.display === "flex";
      collapseProviderPanels();
      if (!open) opencodePanel.style.display = "flex";
    });

    freebuffBtn.addEventListener("click", () => {
      collapseProviderPanels();
      void startDeviceLogin("freebuff", "/_agy/providers/freebuff/accounts/login-start", {}, "Freebuff");
    });

    fbImportBtn.addEventListener("click", async () => {
      showStatus("Importing Freebuff / Codebuff CLI credentials...");
      try {
        const res = await personaApiFetch("/_agy/providers/freebuff/accounts/import-cli", { method: "POST" });
        cachedProvidersState = res;
        showStatus("Imported Freebuff CLI credentials.");
        if (accountsTabActive) renderAccountsViewContent(true);
        if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
      } catch (err) {
        showStatus(String(err?.message || err), true);
      }
    });

    fbKeySaveBtn.addEventListener("click", async () => {
      const apiKey = String(fbKeyInput.value || "").trim();
      if (!apiKey) {
        showStatus("Paste a Freebuff / Codebuff token first.", true);
        return;
      }
      showStatus("Saving Freebuff token and loading catalog...");
      try {
        const res = await personaApiFetch("/_agy/providers/freebuff/accounts/add-key", {
          method: "POST",
          body: { label: String(fbKeyLabel.value || "").trim(), apiKey },
        });
        cachedProvidersState = res;
        fbKeyInput.value = "";
        showStatus("Freebuff account saved.");
        if (accountsTabActive) renderAccountsViewContent(true);
        if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
      } catch (err) {
        showStatus(String(err?.message || err), true);
      }
    });

    ocLoginBtn.addEventListener("click", async () => {
      showStatus("Starting OpenCode sign-in...");
      try {
        const res = await personaApiFetch("/_agy/providers/opencode/accounts/login-start", { method: "POST" });
        const url = res?.verificationUriComplete || res?.verificationUri || res?.authUrl || res?.url || "";
        if (url) {
          try { window.open(url, "_blank"); } catch {}
        }
        if (res?.userCode) {
          codeText.textContent = res.userCode;
          openLink.href = url;
          codeBox.style.display = "flex";
          showStatus("Approve OpenCode sign-in in the browser with the code above.");
        } else {
          showStatus(res?.instructions || res?.message || "Paste your OpenCode API key below to finish connecting.");
          ocKeyDetails.open = true;
        }
      } catch (err) {
        showStatus(`OpenCode sign-in failed: ${String(err?.message || err)}`, true);
      }
    });

    ocImportBtn.addEventListener("click", async () => {
      try {
        await personaApiFetch("/_agy/providers/opencode/accounts/import-cli", { method: "POST" });
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        stopPoll();
        closeAddAccountModal();
      } catch (err) {
        showStatus(`OpenCode import failed: ${String(err?.message || err)}`, true);
      }
    });

    ocKeySaveBtn.addEventListener("click", async () => {
      const apiKey = ocKeyInput.value.trim();
      if (!apiKey) return;
      try {
        await personaApiFetch("/_agy/providers/opencode/accounts/add-key", {
          method: "POST",
          body: { label: ocKeyLabel.value.trim(), apiKey },
        });
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        stopPoll();
        closeAddAccountModal();
      } catch (err) {
        showStatus(String(err?.message || err), true);
      }
    });

    claudeBtn.addEventListener("click", () => {
      const open = claudePanel.style.display === "flex";
      collapseProviderPanels();
      if (!open) claudePanel.style.display = "flex";
    });

    claudeImportBtn.addEventListener("click", async () => {
      try {
        await personaApiFetch("/_agy/providers/claude/accounts/import-cli", { method: "POST" });
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        stopPoll();
        closeAddAccountModal();
      } catch (err) {
        showStatus(`Claude import failed: ${String(err?.message || err)}`, true);
      }
    });

    claudeKeySaveBtn.addEventListener("click", async () => {
      const apiKey = claudeKeyInput.value.trim();
      if (!apiKey) return;
      try {
        await personaApiFetch("/_agy/providers/claude/accounts/add-key", {
          method: "POST",
          body: { label: claudeKeyLabel.value.trim(), apiKey },
        });
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        stopPoll();
        closeAddAccountModal();
      } catch (err) {
        showStatus(String(err?.message || err), true);
      }
    });

    const openExternalAuthUrl = (targetUrl) => {
      const cleanUrl = String(targetUrl || "").trim();
      if (!cleanUrl) return;
      const openExt =
        typeof window.agyAccountBridge?.openExternal === "function"
          ? window.agyAccountBridge.openExternal
          : typeof window.electronNative?.openExternal === "function"
            ? window.electronNative.openExternal
            : null;
      if (openExt) {
        Promise.resolve(openExt(cleanUrl)).catch(() => {
          try { window.open(cleanUrl, "_blank", "noopener,noreferrer"); } catch {}
        });
      } else {
        try { window.open(cleanUrl, "_blank", "noopener,noreferrer"); } catch {}
      }
    };

    let aisOAuthPollTimer = null;
    let aisOAuthSession = null;
    stopAiStudioOAuthPoll = () => {
      if (aisOAuthPollTimer) {
        clearInterval(aisOAuthPollTimer);
        aisOAuthPollTimer = null;
      }
      aisOAuthSession = null;
    };

    const launchAiStudioBrowserFlow = async () => {
      if (busy) return;
      stopAiStudioOAuthPoll();
      busy = true;
      aisLoginBtn.disabled = true;
      showStatus("Opening Google sign-in for AI Studio...");
      let targetUrl = "";
      let instructions =
        "Sign in to Google at aistudio.google.com in the opened browser window. Antigravity will capture your session automatically.";
      let isBrowserSession = false;
      let oauthState = "";
      let oauthSessionId = "";
      try {
        const res = await personaApiFetch("/_agy/providers/aistudio/accounts/login-start", { method: "POST" });
        const fromProxy = String(res?.verificationUriComplete || res?.verificationUri || res?.authUrl || "").trim();
        if (fromProxy) targetUrl = fromProxy;
        if (res?.instructions) instructions = String(res.instructions);
        if ((res?.mode === "browser_session" || res?.mode === "oauth_browser") && res?.state) {
          isBrowserSession = true;
          oauthState = String(res.state);
          oauthSessionId = String(res.sessionId || "");
        }
      } catch (err) {
        instructions = String(
          err?.message ||
            "Could not start AI Studio browser sign-in. Open https://aistudio.google.com/ and sign in with Google."
        );
      } finally {
        busy = false;
        aisLoginBtn.disabled = false;
      }
      if (!isBrowserSession) {
        showStatus(instructions, true);
        return;
      }
      showStatus(instructions);
      aisOAuthSession = { state: oauthState, sessionId: oauthSessionId, startedAt: Date.now() };
      aisOAuthPollTimer = setInterval(async () => {
        if (!aisOAuthSession) {
          stopAiStudioOAuthPoll();
          return;
        }
        if (Date.now() - aisOAuthSession.startedAt > 10 * 60_000) {
          stopAiStudioOAuthPoll();
          showStatus("Google sign-in timed out. Click Sign in with Google to try again.", true);
          return;
        }
        try {
          const polled = await personaApiFetch("/_agy/providers/aistudio/accounts/login-poll", {
            method: "POST",
            body: { state: aisOAuthSession.state, sessionId: aisOAuthSession.sessionId },
          });
          if (polled?.status === "complete") {
            stopAiStudioOAuthPoll();
            aistudioPanel.style.display = "none";
            showStatus(`AI Studio connected${polled?.email ? ` (${polled.email})` : ""}.`);
            await personaApiFetch("/_agy/providers/aistudio/models", { method: "POST" }).catch(() => {});
            await refreshProvidersStateCache();
            if (accountsTabActive) renderAccountsViewContent(true);
            if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
            if (typeof enhanceOpenModelDropdown === "function") enhanceOpenModelDropdown(true);
          } else if (polled?.status === "error" || polled?.status === "expired" || polled?.status === "cancelled") {
            stopAiStudioOAuthPoll();
            showStatus(polled?.error || "Google sign-in cancelled.", polled?.status === "error");
          }
        } catch {}
      }, 2000);
    };

    aistudioBtn.addEventListener("click", () => {
      const open = aistudioPanel.style.display === "flex";
      collapseProviderPanels();
      if (!open) {
        aistudioPanel.style.display = "flex";
        void launchAiStudioBrowserFlow();
      } else {
        stopAiStudioOAuthPoll();
        showStatus("");
      }
    });

    aisLoginBtn.addEventListener("click", () => {
      void launchAiStudioBrowserFlow();
    });

    aisCancelBtn.addEventListener("click", () => {
      const activeSession = aisOAuthSession;
      stopAiStudioOAuthPoll();
      if (activeSession) {
        void personaApiFetch("/_agy/providers/aistudio/accounts/login-cancel", {
          method: "POST",
          body: { state: activeSession.state, sessionId: activeSession.sessionId },
        }).catch(() => {});
      }
      aisLoginBtn.disabled = false;
      busy = false;
      aistudioPanel.style.display = "none";
      showStatus("Cancelled.");
    });

    let gwPollTimer = null;
    let gwLoginSession = null;
    const setGeminiWebBusy = (active) => {
      gwLoginBtn.disabled = Boolean(active);
      gwLoginBtn.classList.toggle("is-busy", Boolean(active));
      gwLoginBtn.innerHTML = active
        ? '<span class="agy-geminiweb-spinner" aria-hidden="true"></span><span>Waiting for Gemini Web sign-in...</span>'
        : "Sign in with Gemini Web";
    };
    stopGeminiWebPoll = () => {
      if (gwPollTimer) {
        clearInterval(gwPollTimer);
        gwPollTimer = null;
      }
      gwLoginSession = null;
      setGeminiWebBusy(false);
    };

    const launchGeminiWebBrowserFlow = async ({ headless = true } = {}) => {
      if (busy) return;
      stopGeminiWebPoll();
      busy = true;
      setGeminiWebBusy(true);
      showStatus(
        headless
          ? "Starting headless Gemini Web session (gemini.google.com)..."
          : "Opening visible browser window for Gemini Web (gemini.google.com)..."
      );
      let instructions =
        "Sign in to Google at gemini.google.com in the browser window. Antigravity will capture your session automatically.";
      let isBrowserSession = false;
      let gwState = "";
      let gwSessionId = "";
      try {
        const res = await personaApiFetch("/_agy/providers/geminiweb/accounts/login-start", {
          method: "POST",
          body: { headless: Boolean(headless) },
        });
        if (res?.instructions) instructions = String(res.instructions);
        if (res?.mode === "browser_session" && res?.state) {
          isBrowserSession = true;
          gwState = String(res.state);
          gwSessionId = String(res.sessionId || "");
        }
      } catch (err) {
        instructions = String(
          err?.message ||
            "Could not start Gemini Web browser sign-in. Open https://gemini.google.com/app and sign in with Google."
        );
      } finally {
        busy = false;
      }
      if (!isBrowserSession) {
        setGeminiWebBusy(false);
        showStatus(instructions, true);
        return;
      }
      showStatus(instructions);
      gwLoginSession = { state: gwState, sessionId: gwSessionId, startedAt: Date.now() };
      gwPollTimer = setInterval(async () => {
        if (!gwLoginSession) {
          stopGeminiWebPoll();
          return;
        }
        if (Date.now() - gwLoginSession.startedAt > 10 * 60_000) {
          stopGeminiWebPoll();
          showStatus("Gemini Web sign-in timed out. Click Sign in with Gemini Web to try again.", true);
          return;
        }
        try {
          const polled = await personaApiFetch("/_agy/providers/geminiweb/accounts/login-poll", {
            method: "POST",
            body: { state: gwLoginSession.state, sessionId: gwLoginSession.sessionId },
          });
          if (polled?.status === "complete") {
            stopGeminiWebPoll();
            geminiWebPanel.style.display = "none";
            showStatus(`Gemini Web connected${polled?.email ? ` (${polled.email})` : ""}.`);
            await personaApiFetch("/_agy/providers/geminiweb/models", { method: "POST" }).catch(() => {});
            await refreshProvidersStateCache();
            if (accountsTabActive) renderAccountsViewContent(true);
            if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
            if (typeof enhanceOpenModelDropdown === "function") enhanceOpenModelDropdown(true);
          } else if (polled?.status === "error" || polled?.status === "expired" || polled?.status === "cancelled") {
            stopGeminiWebPoll();
            showStatus(polled?.error || "Gemini Web sign-in cancelled.", polled?.status === "error");
          }
        } catch {}
      }, 2000);
    };

    geminiWebBtn.addEventListener("click", () => {
      const open = geminiWebPanel.style.display === "flex";
      collapseProviderPanels();
      if (!open) {
        geminiWebPanel.style.display = "flex";
        void launchGeminiWebBrowserFlow({ headless: true });
      } else {
        stopGeminiWebPoll();
        showStatus("");
      }
    });

    gwLoginBtn.addEventListener("click", () => {
      void launchGeminiWebBrowserFlow({ headless: true });
    });

    gwVisibleLoginBtn.addEventListener("click", () => {
      void launchGeminiWebBrowserFlow({ headless: false });
    });

    gwImportBtn.addEventListener("click", async () => {
      showStatus("Importing Gemini Web browser session...");
      try {
        const res = await personaApiFetch("/_agy/providers/geminiweb/accounts/import-session", { method: "POST" });
        stopGeminiWebPoll();
        geminiWebPanel.style.display = "none";
        showStatus(`Gemini Web connected${res?.email ? ` (${res.email})` : ""}.`);
        await refreshProvidersStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        if (typeof scheduleAccountUiRender === "function") scheduleAccountUiRender();
        if (typeof enhanceOpenModelDropdown === "function") enhanceOpenModelDropdown(true);
      } catch (err) {
        showStatus(`Gemini Web import failed: ${String(err?.message || err)}`, true);
      }
    });

    gwCancelBtn.addEventListener("click", () => {
      const activeSession = gwLoginSession;
      stopGeminiWebPoll();
      if (activeSession) {
        void personaApiFetch("/_agy/providers/geminiweb/accounts/login-cancel", {
          method: "POST",
          body: { state: activeSession.state, sessionId: activeSession.sessionId },
        }).catch(() => {});
      }
      busy = false;
      geminiWebPanel.style.display = "none";
      showStatus("Cancelled.");
    });

    minimaxBtn.addEventListener("click", () => {
      collapseProviderPanels();
      regionRow.style.display = "flex";
      keyDetails.style.display = "block";
      void startDeviceLogin("minimax", "/_agy/persona/minimax/login/start", { region: regionSel.value }, "MiniMax");
    });

    tokenmaxxingBtn.addEventListener("click", () => {
      collapseProviderPanels();
      void startDeviceLogin("tokenmaxxing", "/_agy/tokenmaxxing/login/start", {}, "Tokenmaxxing");
    });

    cancelMmBtn.addEventListener("click", async () => {
      const cancelPath =
        activePendingOAuth?.cancelPath ||
        (activeDeviceFlow === "tokenmaxxing"
          ? "/_agy/tokenmaxxing/login/cancel"
          : activeDeviceFlow === "freebuff"
            ? "/_agy/providers/freebuff/accounts/login-cancel"
            : "/_agy/persona/minimax/login/cancel");
      stopPendingOAuthPoll(true);
      codeBox.style.display = "none";
      try { await personaApiFetch(cancelPath, { method: "POST" }); } catch {}
      showStatus("Cancelled.");
    });

    keySaveBtn.addEventListener("click", async () => {
      const apiKey = keyInput.value.trim();
      if (!apiKey) return;
      try {
        await personaApiFetch("/_agy/persona/minimax/accounts/add-key", {
          method: "POST",
          body: { label: keyLabel.value.trim(), region: regionSel.value, apiKey },
        });
        await refreshPersonaStateCache();
        if (accountsTabActive) renderAccountsViewContent(true);
        stopPoll();
        closeAddAccountModal();
      } catch (err) {
        showStatus(String(err?.message || err), true);
      }
    });

    bd.appendChild(modal);
    document.body.appendChild(bd);
    if (initialType === "minimax") {
      minimaxBtn.focus();
    } else if (initialType === "freebuff") {
      collapseProviderPanels();
      freebuffBtn.focus();
      void startDeviceLogin("freebuff", "/_agy/providers/freebuff/accounts/login-start", {}, "Freebuff");
    } else if (initialType === "aistudio") {
      collapseProviderPanels();
      aistudioBtn.focus();
      aistudioPanel.style.display = "flex";
      const aisErr = String(cachedProvidersState?.aistudio?.catalogError || "").trim();
      if (aisErr) {
        showStatus(aisErr, true);
      } else {
        void launchAiStudioBrowserFlow();
      }
    } else if (initialType === "geminiweb") {
      collapseProviderPanels();
      geminiWebBtn.focus();
      geminiWebPanel.style.display = "flex";
      void launchGeminiWebBrowserFlow();
    }
  }

  let lastMenuRenderSig = "";
  let lastAccountsRenderSig = "";
  let accountUiRafId = null;

  function scheduleAccountUiRender() {
    if (accountUiRafId !== null) return;
    const run = () => {
      accountUiRafId = null;
      const bar = document.getElementById(SIDEBAR_PROFILE_BAR_ID);
      if (bar) updateSidebarProfileBarContent(bar);
      if (menuOpen) renderMenu();
      if (accountsTabActive) renderAccountsViewContent();
    };
    if (typeof window.requestAnimationFrame === "function") {
      accountUiRafId = window.requestAnimationFrame(run);
    } else {
      accountUiRafId = setTimeout(run, 16);
    }
  }

  function renderMenu(force = false) {
    syncThemeClass();
    const menu = getOrCreateMenu();
    const mmState = window.__agyMultiMonitorUi?.getState?.();
    const mmEnabled = Boolean(mmState?.config?.enabled);
    const mmMode = mmState?.config?.workflowMode || "active-vs-inactive";
    const tabState = window.__agyTabStrip?.getState?.();
    const curTabBarEnabled = tabState?.tabBarEnabled !== false;
    const curTabBarPos = tabState?.tabBarPosition === "bottom" ? "bottom" : "top";
    const curSidebarVisible = tabState?.sidebarVisible !== false;
    const curSidebarSide = tabState?.sidebarPosition === "right" ? "right" : "left";
    const nextSig = `${computeAccountListSignature()}|mm:${mmEnabled}:${mmMode}|tb:${curTabBarEnabled}:${curTabBarPos}|sb:${curSidebarVisible}:${curSidebarSide}`;
    if (!force && !menu.hidden && nextSig === lastMenuRenderSig && menu.childElementCount > 0) {
      return;
    }
    lastMenuRenderSig = nextSig;

    const frag = document.createDocumentFragment();
    const menuHead = document.createElement("div");
    menuHead.className = "agy-menu-compact-head";
    const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const activePlan = getActiveAccountPlanLabel();
    const headerLabel = document.createElement("span");
    headerLabel.className = "agy-menu-title";
    headerLabel.textContent = displayName;
    const planEl = document.createElement("span");
    planEl.className = "agy-menu-plan";
    planEl.dataset.plan = getPlanBucketKey(activePlan);
    planEl.textContent = `\u00b7 ${activePlan}`;
    menuHead.appendChild(headerLabel);
    menuHead.appendChild(planEl);
    frag.appendChild(menuHead);

    const headDiv = document.createElement("div");
    headDiv.className = "agy-m3-divider";
    frag.appendChild(headDiv);

    const list = document.createElement("div");
    list.className = "agy-menu-compact-list";

    const mkItemBtn = (label, { rightEl = null, check = null, onClick } = {}) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "agy-menu-item";
      const left = document.createElement("span");
      left.className = "agy-menu-item-left";
      if (check !== null) {
        const ck = document.createElement("span");
        ck.className = "agy-menu-check";
        ck.textContent = check ? "\u2713" : "";
        left.appendChild(ck);
      }
      const txt = document.createElement("span");
      txt.textContent = label;
      left.appendChild(txt);
      btn.appendChild(left);
      if (rightEl) {
        btn.appendChild(rightEl);
      }
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (typeof onClick === "function") onClick(btn);
      });
      return btn;
    };

    const mkSubmenuWrap = (label, badgeText, buildItems) => {
      const wrap = document.createElement("div");
      wrap.className = "agy-menu-item-wrap";
      wrap.dataset.submenuKey = label;
      const right = document.createElement("span");
      right.className = "agy-menu-item-right";
      if (badgeText) {
        const badge = document.createElement("span");
        badge.textContent = badgeText;
        right.appendChild(badge);
      }
      const chev = document.createElement("span");
      chev.className = "agy-menu-item-chev";
      chev.textContent = "\u203a";
      right.appendChild(chev);

      const trigger = mkItemBtn(label, {
        rightEl: right,
        onClick: () => {
          if (submenuCloseTimer) {
            clearTimeout(submenuCloseTimer);
            submenuCloseTimer = null;
          }
          const isOpen = wrap.dataset.open === "1";
          for (const other of list.querySelectorAll(".agy-menu-item-wrap[data-open='1']")) {
            other.dataset.open = "0";
            other.querySelector("button")?.setAttribute("aria-expanded", "false");
          }
          openSubmenuKey = isOpen ? null : label;
          wrap.dataset.open = isOpen ? "0" : "1";
          trigger.setAttribute("aria-expanded", isOpen ? "false" : "true");
          if (!isOpen) positionSubmenu(wrap, sub);
        },
      });
      trigger.setAttribute("aria-haspopup", "menu");
      trigger.setAttribute("aria-expanded", "false");

      const sub = document.createElement("div");
      sub.className = "agy-menu-submenu";
      sub.setAttribute("role", "menu");
      sub.dataset.side = document.getElementById(MENU_ID)?.dataset?.subSide || "right";
      buildItems(sub);
      if (openSubmenuKey === label) {
        wrap.dataset.open = "1";
        trigger.setAttribute("aria-expanded", "true");
      }

      const openThisSub = () => {
        if (submenuCloseTimer) {
          clearTimeout(submenuCloseTimer);
          submenuCloseTimer = null;
        }
        for (const other of list.querySelectorAll(".agy-menu-item-wrap[data-open='1']")) {
          if (other !== wrap) {
            other.dataset.open = "0";
            other.querySelector("button")?.setAttribute("aria-expanded", "false");
          }
        }
        openSubmenuKey = label;
        wrap.dataset.open = "1";
        trigger.setAttribute("aria-expanded", "true");
        positionSubmenu(wrap, sub);
      };

      wrap.addEventListener("mouseenter", openThisSub);
      wrap.addEventListener("focusin", () => positionSubmenu(wrap, sub));
      sub.addEventListener("mouseenter", openThisSub);
      wrap.addEventListener("mouseleave", () => {
        if (submenuCloseTimer) clearTimeout(submenuCloseTimer);
        submenuCloseTimer = setTimeout(() => {
          submenuCloseTimer = null;
          const hovered =
            (typeof wrap.matches === "function" && wrap.matches(":hover")) ||
            (typeof sub.matches === "function" && sub.matches(":hover"));
          if (hovered) return;
          if (openSubmenuKey === label) openSubmenuKey = null;
          wrap.dataset.open = "0";
          trigger.setAttribute("aria-expanded", "false");
        }, 280);
      });

      wrap.appendChild(trigger);
      wrap.appendChild(sub);
      return wrap;
    };

    list.appendChild(
      mkItemBtn("Accounts", {
        onClick: () => {
          closeMenu();
          openAccountsSettingsFromUi();
        },
      })
    );

    const viewUsageWrap = mkSubmenuWrap("View Usage", "", (sub) => {
      sub.classList.add("agy-menu-usage-submenu");
      const host = document.createElement("div");
      host.setAttribute("data-agy-usage-host", "sidebar-menu");
      const loading = document.createElement("div");
      loading.className = "agy-menu-usage-loading";
      loading.textContent = "Loading usage...";
      host.appendChild(loading);
      sub.appendChild(host);
    });
    const refreshViewUsageSubmenu = () => {
      enhanceOpenUsagePopup();
      if (typeof refreshUsage === "function") {
        void Promise.resolve(refreshUsage(false))
          .then(() => enhanceOpenUsagePopup())
          .catch(() => {});
      }
    };
    viewUsageWrap.addEventListener("mouseenter", refreshViewUsageSubmenu);
    viewUsageWrap.querySelector("button")?.addEventListener("click", refreshViewUsageSubmenu);
    list.appendChild(viewUsageWrap);

    // Multi-Monitor row with submenu for all dual-display controls.
    list.appendChild(
      mkSubmenuWrap("Multi-Monitor", mmEnabled ? "On" : "", (sub) => {
        sub.appendChild(
          mkItemBtn("Multi-Monitor Bridge", {
            check: mmEnabled,
            onClick: () => {
              const bridge = getActiveMultiMonitorBridge();
              if (bridge && typeof bridge.setEnabled === "function") {
                const pinnedIds =
                  !mmEnabled && typeof window.__agyTabStrip?.getPinnedIds === "function"
                    ? window.__agyTabStrip.getPinnedIds()
                    : undefined;
                void Promise.resolve(bridge.setEnabled(!mmEnabled, pinnedIds ? { pinnedIds } : undefined))
                  .then(() => renderMenu(true))
                  .catch(() => {});
              } else {
                closeMenu();
                openMultiMonitorSettingsFromUi();
              }
            },
          })
        );
        const d1 = document.createElement("div");
        d1.className = "agy-m3-divider";
        sub.appendChild(d1);
        for (const [modeId, modeLabel] of [
          ["active-vs-inactive", "Active / Inactive Split"],
          ["even-split", "Even Bridge (50/50)"],
          ["focused-primary", "Focus + Dashboard"],
        ]) {
          sub.appendChild(
            mkItemBtn(modeLabel, {
              check: mmMode === modeId,
              onClick: () => {
                const bridge = getActiveMultiMonitorBridge();
                if (bridge && typeof bridge.updateConfig === "function") {
                  void Promise.resolve(bridge.updateConfig({ workflowMode: modeId }))
                    .then(() => renderMenu(true))
                    .catch(() => {});
                }
              },
            })
          );
        }
        const d2 = document.createElement("div");
        d2.className = "agy-m3-divider";
        sub.appendChild(d2);
        sub.appendChild(
          mkItemBtn("Swap Monitors", {
            onClick: () => {
              const bridge = getActiveMultiMonitorBridge();
              if (bridge && typeof bridge.swapMonitors === "function") {
                void Promise.resolve(bridge.swapMonitors()).catch(() => {});
              }
              closeMenu();
            },
          })
        );
        sub.appendChild(
          mkItemBtn("Re-snap Windows", {
            onClick: () => {
              const bridge = getActiveMultiMonitorBridge();
              const fn = bridge?.resnapWindows || bridge?.resnap;
              if (typeof fn === "function") {
                void Promise.resolve(fn.call(bridge)).catch(() => {});
              }
              closeMenu();
            },
          })
        );
        sub.appendChild(
          mkItemBtn("Multi-Monitor Settings...", {
            onClick: () => {
              closeMenu();
              openMultiMonitorSettingsFromUi();
            },
          })
        );
      })
    );

    // Tabs & Sidebar controls row with submenu (independent toggle + dock side).
    const tabsSummary = curTabBarEnabled ? (curTabBarPos === "bottom" ? "Bottom" : "Top") : "Off";
    list.appendChild(
      mkSubmenuWrap("Tabs & Sidebar", tabsSummary, (sub) => {
        sub.appendChild(
          mkItemBtn("Browser Tabs (Pinned)", {
            check: curTabBarEnabled,
            onClick: () => {
              window.__agyTabStrip?.toggleTabBar?.();
              renderMenu(true);
            },
          })
        );
        for (const [id, label] of [
          ["top", "Tabs on Top"],
          ["bottom", "Tabs on Bottom"],
        ]) {
          sub.appendChild(
            mkItemBtn(label, {
              check: curTabBarEnabled && curTabBarPos === id,
              onClick: () => {
                window.__agyTabStrip?.setTabBarPosition?.(id);
                renderMenu(true);
              },
            })
          );
        }
        const dPos = document.createElement("div");
        dPos.className = "agy-m3-divider";
        sub.appendChild(dPos);
        sub.appendChild(
          mkItemBtn("Sidebar", {
            check: curSidebarVisible,
            onClick: () => {
              window.__agyTabStrip?.toggleSidebar?.();
              renderMenu(true);
            },
          })
        );
        for (const [id, label] of [
          ["left", "Sidebar Left"],
          ["right", "Sidebar Right"],
        ]) {
          sub.appendChild(
            mkItemBtn(label, {
              check: curSidebarVisible && curSidebarSide === id,
              onClick: () => {
                window.__agyTabStrip?.setSidebarPosition?.(id);
                renderMenu(true);
              },
            })
          );
        }
      })
    );

    frag.appendChild(list);

    const botDiv = document.createElement("div");
    botDiv.className = "agy-m3-divider";
    frag.appendChild(botDiv);

    const footList = document.createElement("div");
    footList.className = "agy-menu-compact-list";
    footList.appendChild(
      mkItemBtn("Appearance", {
        onClick: () => {
          closeMenu();
          openAppearanceSettingsFromUi();
        },
      })
    );
    footList.appendChild(
      mkItemBtn("Settings", {
        onClick: () => {
          closeMenu();
          clickNativeSettingsButton();
        },
      })
    );
    footList.appendChild(
      mkItemBtn("SSH / Remote", {
        onClick: () => {
          closeMenu();
          clickNativeSshButton();
        },
      })
    );
    frag.appendChild(footList);

    if (menuError) {
      const errEl = document.createElement("div");
      errEl.className = "agy-m3-error";
      errEl.textContent = menuError;
      frag.appendChild(errEl);
    }

    menu.replaceChildren(frag);
    positionMenu(menu, currentAnchor);
    if (menuOpen) enhanceOpenUsagePopup();
  }

  function openMenu() {
    if (!currentAnchor || !currentAnchor.isConnected) {
      currentAnchor =
        document.querySelector(".agy-tabstrip-profile") ||
        document.getElementById(SIDEBAR_PROFILE_BAR_ID) ||
        null;
    }
    if (!currentAnchor) return;
    menuOpen = true;
    menuError = null;
    currentAnchor.setAttribute("aria-expanded", "true");
    renderMenu(true);
  }

  function closeMenu() {
    menuOpen = false;
    openSubmenuKey = null;
    if (submenuCloseTimer) {
      clearTimeout(submenuCloseTimer);
      submenuCloseTimer = null;
    }
    lastMenuRenderSig = "";
    const menu = document.getElementById(MENU_ID);
    if (menu) menu.hidden = true;
    if (currentAnchor) currentAnchor.setAttribute("aria-expanded", "false");
  }

  function handleProfileTriggerClick(anchorEl) {
    if (!(anchorEl instanceof HTMLElement)) return;
    const menu = document.getElementById(MENU_ID);
    if (menuOpen && currentAnchor === anchorEl && menu && menu.isConnected && !menu.hidden) {
      closeMenu();
      return;
    }
    if (currentAnchor && currentAnchor !== anchorEl && currentAnchor.isConnected) {
      currentAnchor.setAttribute("aria-expanded", "false");
    }
    currentAnchor = anchorEl;
    openMenu();
    void Promise.all([refreshStatus(), refreshConfigAndIdentity(), refreshUsage(false)]).then(() => {
      if (menuOpen && currentAnchor) renderMenu(true);
    });
  }

  function toggleMenu() {
    if (menuOpen) {
      closeMenu();
      return;
    }
    if (currentAnchor) openMenu();
    void Promise.all([refreshStatus(), refreshConfigAndIdentity(), refreshUsage(false)]).then(() => {
      if (menuOpen && currentAnchor) renderMenu(true);
    });
  }

  // ---- Shared Remote/Local Configuration Form Builder ----
  function buildAccountManagerContent(opts = {}) {
    const { isSetupModal = false, onDone = null } = opts;
    const container = document.createElement("div");
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "12px";

    const cfg = latestConfig || { accountMode: "local", remoteSync: {} };
    let selectedMode = cfg.accountMode === "remote" ? "remote" : "local";

    if (isSetupModal) {
      const idCard = document.createElement("div");
      idCard.className = "agy-card";
      const idHeader = document.createElement("div");
      idHeader.className = "agy-card-header";
      const idLeft = document.createElement("div");
      idLeft.style.display = "flex";
      idLeft.style.alignItems = "center";
      idLeft.style.gap = "12px";

      const avUrl = getAvatarUrl();
      if (avUrl) {
        const avImg = document.createElement("img");
        avImg.className = "agy-m3-avatar-lg";
        avImg.src = avUrl;
        avImg.alt = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
        idLeft.appendChild(avImg);
      }
      const idText = document.createElement("div");
      const idTitle = document.createElement("div");
      idTitle.className = "agy-card-title";
      idTitle.textContent = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
      const idSub = document.createElement("div");
      idSub.className = "agy-card-sub";
      idSub.textContent = "Choose remote server sync or local accounts. Chats stay preserved when switching backends.";
      idText.appendChild(idTitle);
      idText.appendChild(idSub);
      idLeft.appendChild(idText);
      idHeader.appendChild(idLeft);
      idCard.appendChild(idHeader);
      container.appendChild(idCard);
    } else {
      renderUnifiedProviderAccounts(container, {
        onMutate: (nextForce = true) => renderAccountsViewContent(nextForce),
      });
    }

    // Source configuration card: Remote SSH Sync vs Local Profile
    const srcCard = document.createElement("div");
    srcCard.className = "agy-card";

    const seg = document.createElement("div");
    seg.className = "agy-seg-tabs";
    const remoteBtn = document.createElement("button");
    remoteBtn.type = "button";
    remoteBtn.className = "agy-seg-btn";
    remoteBtn.textContent = "Sync with server";
    const localBtn = document.createElement("button");
    localBtn.type = "button";
    localBtn.className = "agy-seg-btn";
    localBtn.textContent = "Run locally";
    seg.appendChild(remoteBtn);
    seg.appendChild(localBtn);
    srcCard.appendChild(seg);

    const bodyArea = document.createElement("div");
    bodyArea.style.display = "flex";
    bodyArea.style.flexDirection = "column";
    bodyArea.style.gap = "10px";
    srcCard.appendChild(bodyArea);

    const statusLine = document.createElement("div");
    statusLine.className = "agy-status-msg";

    function renderModeForm() {
      remoteBtn.setAttribute("data-active", selectedMode === "remote" ? "true" : "false");
      localBtn.setAttribute("data-active", selectedMode === "local" ? "true" : "false");
      bodyArea.innerHTML = "";

      if (selectedMode === "remote") {
        const desc = document.createElement("div");
        desc.className = "agy-card-sub";
        desc.textContent = "Pull Antigravity account credentials and Claude rules over SSH without overwriting local chats.";
        bodyArea.appendChild(desc);

        const grid = document.createElement("div");
        grid.className = "agy-form-grid";

        const fHost = document.createElement("div");
        fHost.className = "agy-field";
        const lHost = document.createElement("label");
        lHost.textContent = "SSH Host";
        const iHost = document.createElement("input");
        iHost.className = "agy-input";
        iHost.placeholder = "devbox";
        iHost.value = cfg.remoteSync?.host || "devbox";
        fHost.appendChild(lHost);
        fHost.appendChild(iHost);

        const fUser = document.createElement("div");
        fUser.className = "agy-field";
        const lUser = document.createElement("label");
        lUser.textContent = "SSH User (optional)";
        const iUser = document.createElement("input");
        iUser.className = "agy-input";
        iUser.placeholder = "dev";
        iUser.value = cfg.remoteSync?.user || "";
        fUser.appendChild(lUser);
        fUser.appendChild(iUser);

        const fPort = document.createElement("div");
        fPort.className = "agy-field";
        const lPort = document.createElement("label");
        lPort.textContent = "SSH Port";
        const iPort = document.createElement("input");
        iPort.className = "agy-input";
        iPort.type = "number";
        iPort.value = String(cfg.remoteSync?.sshPort || 22);
        fPort.appendChild(lPort);
        fPort.appendChild(iPort);

        grid.appendChild(fHost);
        grid.appendChild(fUser);
        grid.appendChild(fPort);
        bodyArea.appendChild(grid);

        if (cfg.remoteSync?.lastSyncAt) {
          statusLine.textContent = `Last synced: ${new Date(cfg.remoteSync.lastSyncAt).toLocaleString()}`;
        } else if (cfg.remoteSync?.lastError) {
          statusLine.textContent = `Last error: ${cfg.remoteSync.lastError}`;
        } else {
          statusLine.textContent = "";
        }

        const btnRow = document.createElement("div");
        btnRow.className = "agy-btn-row";
        const syncBtn = document.createElement("button");
        syncBtn.type = "button";
        syncBtn.className = "agy-btn-primary";
        syncBtn.textContent = "Connect & Sync now";
        syncBtn.addEventListener("click", async () => {
          if (typeof window.agyAccountBridge?.syncRemote !== "function") {
            statusLine.textContent = "Restart Antigravity once or run: agentic-patches accounts setup --remote " + (iHost.value.trim() || "devbox");
            return;
          }
          syncBtn.disabled = true;
          statusLine.textContent = "Syncing accounts over SSH...";
          try {
            const res = await window.agyAccountBridge.syncRemote({
              host: iHost.value.trim(),
              user: iUser.value.trim(),
              sshPort: Number(iPort.value) || 22,
              enabled: true,
              syncClaude: true,
            });
            latestStatus = res.status;
            usageFetchedAt = 0;
            await Promise.all([refreshConfigAndIdentity(), refreshUsage(true)]);
            statusLine.textContent = `Synced ${res.syncedProfiles.length} account(s) cleanly. Reloading IDE...`;
            scheduleDomScan();
            if (isSetupModal) {
              setTimeout(() => window.location.reload(), 600);
            }
            if (onDone) onDone();
          } catch (err) {
            statusLine.textContent = `Sync failed: ${err?.message || err}`;
          } finally {
            syncBtn.disabled = false;
          }
        });
        btnRow.appendChild(syncBtn);

        if (isSetupModal) {
          const skipBtn = document.createElement("button");
          skipBtn.type = "button";
          skipBtn.className = "agy-btn-secondary";
          skipBtn.textContent = "Dismiss";
          skipBtn.addEventListener("click", () => {
            setupDismissed = true;
            closeSetupModal();
          });
          btnRow.appendChild(skipBtn);
        }

        bodyArea.appendChild(btnRow);
        bodyArea.appendChild(statusLine);
      } else {
        const desc = document.createElement("div");
        desc.className = "agy-card-sub";
        desc.textContent = "Snapshot your current Antigravity login as a switchable local profile without overwriting chats.";
        bodyArea.appendChild(desc);

        const fName = document.createElement("div");
        fName.className = "agy-field";
        const lName = document.createElement("label");
        lName.textContent = "Profile label";
        const iName = document.createElement("input");
        iName.className = "agy-input";
        iName.placeholder = "default, work, secondary";
        iName.value = "default";
        fName.appendChild(lName);
        fName.appendChild(iName);
        bodyArea.appendChild(fName);

        const btnRow = document.createElement("div");
        btnRow.className = "agy-btn-row";
        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "agy-btn-primary";
        saveBtn.textContent = "Save current account";
        saveBtn.addEventListener("click", async () => {
          const profileLabel = iName.value.trim() || "default";
          if (typeof window.agyAccountBridge?.saveLocalProfile !== "function") {
            statusLine.textContent = "Restart Antigravity once or run: agentic-patches accounts save " + profileLabel;
            return;
          }
          saveBtn.disabled = true;
          try {
            const res = await window.agyAccountBridge.saveLocalProfile(profileLabel);
            latestStatus = res.status;
            await refreshConfigAndIdentity();
            statusLine.textContent = `Saved local profile "${res.profile}". Sign into another Google account and repeat to add more.`;
            scheduleDomScan();
            if (onDone) onDone();
          } catch (err) {
            statusLine.textContent = err?.message || "Failed to save profile";
          } finally {
            saveBtn.disabled = false;
          }
        });
        btnRow.appendChild(saveBtn);

        const signInBtn = document.createElement("button");
        signInBtn.type = "button";
        signInBtn.className = "agy-btn-secondary";
        signInBtn.textContent = "Sync from devbox";
        signInBtn.addEventListener("click", async () => {
          signInBtn.disabled = true;
          try {
            if (typeof window.agyAccountBridge?.syncRemote === "function") {
              latestStatus = await window.agyAccountBridge.syncRemote();
              usageFetchedAt = 0;
              void refreshUsage(true);
              if (isSetupModal) closeSetupModal();
            }
          } catch (err) {
            statusLine.textContent = err?.message || "Sync failed";
          } finally {
            signInBtn.disabled = false;
          }
        });
        btnRow.appendChild(signInBtn);

        if (isSetupModal) {
          const localOnlyBtn = document.createElement("button");
          localOnlyBtn.type = "button";
          localOnlyBtn.className = "agy-btn-secondary";
          localOnlyBtn.textContent = "Use local mode";
          localOnlyBtn.addEventListener("click", async () => {
            if (typeof window.agyAccountBridge?.saveConfig === "function") {
              await window.agyAccountBridge.saveConfig({ accountMode: "local" });
              await refreshConfigAndIdentity();
            }
            setupDismissed = true;
            closeSetupModal();
          });
          btnRow.appendChild(localOnlyBtn);
        }

        bodyArea.appendChild(btnRow);
        bodyArea.appendChild(statusLine);
      }
    }

    remoteBtn.addEventListener("click", () => {
      selectedMode = "remote";
      renderModeForm();
    });
    localBtn.addEventListener("click", () => {
      selectedMode = "local";
      renderModeForm();
    });
    renderModeForm();

    if (isSetupModal) {
      container.appendChild(srcCard);
    }
    return container;
  }

  // ---- Settings "Accounts" Tab & Content Pane Injection ----
  const SETTINGS_NAV_LABELS = new Set([
    "general",
    "application",
    "appearance",
    "shortcuts",
    "notifications",
    "models",
    "models & usage",
    "models and usage",
    "environment",
    "browser",
    "agents",
    "agent",
    "customizations",
    "plugins",
    "mcp",
    "skills",
    "rules",
    "hooks",
    "extensions",
    "privacy",
    "billing",
    "account",
    "advanced",
    "keyboard shortcuts",
    "editor",
    "terminal",
    "chat",
  ]);

  let cachedSettingsNavInfo = null;

  const ICON_SPAN_SELECTOR = ".google-symbols, .material-symbols-outlined, .material-icons, [aria-hidden='true'], svg";

  function getCleanNavButtonLabel(btn) {
    if (!btn || !(btn instanceof HTMLElement)) return "";
    const testId = String(btn.getAttribute?.("data-testid") || "").trim();
    if (testId.startsWith("settings-nav-item-")) {
      const suffix = testId.slice("settings-nav-item-".length).trim().toLowerCase();
      if (suffix) return suffix;
    }
    const spans = btn.querySelectorAll ? btn.querySelectorAll("span") : [];
    for (const span of spans) {
      if (
        span.getAttribute?.("aria-hidden") === "true" ||
        span.classList?.contains("google-symbols") ||
        span.classList?.contains("material-symbols-outlined") ||
        span.classList?.contains("material-icons")
      ) {
        continue;
      }
      if (span.closest?.(ICON_SPAN_SELECTOR)) continue;
      const txt = (span.textContent || "").trim().toLowerCase();
      if (txt) return txt;
    }
    try {
      const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (parent && parent.closest?.(ICON_SPAN_SELECTOR)) continue;
        const txt = (node.nodeValue || "").trim().toLowerCase();
        if (txt) return txt;
      }
    } catch {}
    return (btn.textContent || "").trim().toLowerCase();
  }

  function applyClonedNavLabelAndIcon(btn, labelText, svgInnerHtml) {
    if (!btn) return;
    btn.removeAttribute?.("data-testid");
    let replacedText = false;
    const spans = btn.querySelectorAll ? btn.querySelectorAll("span") : [];
    for (const span of spans) {
      if (
        span.getAttribute?.("aria-hidden") === "true" ||
        span.classList?.contains("google-symbols") ||
        span.classList?.contains("material-symbols-outlined") ||
        span.classList?.contains("material-icons")
      ) {
        continue;
      }
      if (span.closest?.(ICON_SPAN_SELECTOR)) continue;
      if ((span.textContent || "").trim()) {
        span.textContent = labelText;
        replacedText = true;
        break;
      }
    }
    if (!replacedText) {
      try {
        const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
        let txtNode;
        while ((txtNode = walker.nextNode())) {
          const parent = txtNode.parentElement;
          if (parent && parent.closest?.(ICON_SPAN_SELECTOR)) continue;
          if ((txtNode.nodeValue || "").trim()) {
            txtNode.nodeValue = labelText;
            replacedText = true;
            break;
          }
        }
      } catch {}
    }
    if (!replacedText) {
      btn.textContent = labelText;
    }

    const createIconSvg = () => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", "16");
      svg.setAttribute("height", "16");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      svg.style.flexShrink = "0";
      svg.innerHTML = svgInnerHtml;
      return svg;
    };

    const existingSvg = btn.querySelector?.("svg");
    if (existingSvg) {
      existingSvg.setAttribute("viewBox", "0 0 24 24");
      existingSvg.setAttribute("fill", "none");
      existingSvg.setAttribute("stroke", "currentColor");
      existingSvg.setAttribute("stroke-width", "2");
      existingSvg.setAttribute("stroke-linecap", "round");
      existingSvg.setAttribute("stroke-linejoin", "round");
      existingSvg.innerHTML = svgInnerHtml;
      return;
    }
    const existingGlyph = btn.querySelector?.(".google-symbols, .material-symbols-outlined, .material-icons");
    if (existingGlyph && existingGlyph.parentElement) {
      existingGlyph.replaceWith(createIconSvg());
    }
  }

  function scanSettingsNavInRoots(roots) {
    const groups = new Map();
    const candidates = [];
    for (const root of roots) {
      for (const el of root.querySelectorAll("button, [role='tab'], a, [role='button']")) {
        candidates.push(el);
      }
    }
    for (const btn of candidates) {
      if (!(btn instanceof HTMLElement)) continue;
      const testId = String(btn.getAttribute?.("data-testid") || "").trim();
      const isNativeSettingsNavItem = testId.startsWith("settings-nav-item-");
      const label = getCleanNavButtonLabel(btn);
      if (!isNativeSettingsNavItem && !SETTINGS_NAV_LABELS.has(label)) continue;
      if (
        btn.id === SETTINGS_TAB_ID ||
        btn.id === SETTINGS_MODS_TAB_ID ||
        btn.id === SETTINGS_MM_TAB_ID ||
        btn.closest(
          `#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}, #${MM_VIEW_ID}, #${APPEARANCE_PANEL_ID}, #${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}, #agy-browser-tabstrip, #agy-sidebar-context-menu`
        )
      ) {
        continue;
      }
      // Walk up to 3 ancestor levels so buttons wrapped in <li> or <div> still group under their shared list container.
      let anc = btn.parentElement;
      for (let depth = 0; depth < 3 && anc; depth += 1) {
        if (!groups.has(anc)) groups.set(anc, []);
        const list = groups.get(anc);
        if (!list.some((x) => x.btn === btn)) {
          list.push({ btn, label, isNativeSettingsNavItem });
        }
        anc = anc.parentElement;
      }
    }

    // Prefer the most specific (deepest) container that holds vertically stacked settings nav buttons.
    const SETTINGS_EXCLUSIVE_LABELS = new Set(["general", "appearance", "notifications", "shortcuts", "models"]);
    const validContainers = [...groups.entries()]
      .filter(([container, matched]) => {
        const insideSidebar = Boolean(
          container.matches?.("[data-testid='settings-sidebar']") ||
            container.closest?.("[data-testid='settings-sidebar']")
        );
        const insideDialog = Boolean(container.closest?.("[role='dialog'], [role='alertdialog']"));
        const hasNativeItem = matched.some((m) => m.isNativeSettingsNavItem);
        const hasExclusive = matched.some((m) => SETTINGS_EXCLUSIVE_LABELS.has(m.label));
        if (!insideSidebar && !insideDialog && !hasNativeItem && !hasExclusive) return false;
        return matched.length >= 3 || (insideSidebar && matched.length >= 2 && hasNativeItem);
      })
      .sort((a, b) => {
        const aHasAnchor = a[1].some((m) => m.label === "browser" || m.label === "models" || m.label === "general");
        const bHasAnchor = b[1].some((m) => m.label === "browser" || m.label === "models" || m.label === "general");
        if (aHasAnchor !== bHasAnchor) return bHasAnchor ? 1 : -1;
        if (b[0].contains(a[0])) return -1;
        if (a[0].contains(b[0])) return 1;
        return b[1].length - a[1].length;
      });

    for (const [listContainer, matched] of validContainers) {
      const containerStyle = getComputedStyle(listContainer);
      if (containerStyle.flexDirection === "row") continue;

      const items = matched
        .map((m) => ({ ...m, rect: m.btn.getBoundingClientRect() }))
        .filter((m) => m.rect.width >= 50 && m.rect.height >= 16)
        .sort((a, b) => a.rect.top - b.rect.top);
      const insideSidebar = Boolean(
        listContainer.matches?.("[data-testid='settings-sidebar']") ||
          listContainer.closest?.("[data-testid='settings-sidebar']")
      );
      if (items.length < (insideSidebar ? 2 : 3)) continue;

      let verticalOk = true;
      for (let i = 1; i < items.length; i += 1) {
        if (
          Math.abs(items[i].rect.left - items[0].rect.left) > 20 ||
          items[i].rect.top <= items[i - 1].rect.top
        ) {
          verticalOk = false;
          break;
        }
      }
      if (!verticalOk) continue;

      // Pick an inactive sibling button so Accounts does not inherit active background highlight.
      const inactive =
        items.find((m) => m.label !== "general" && getComputedStyle(m.btn).backgroundColor === "rgba(0, 0, 0, 0)") ||
        items.find((m) => m.label === "browser") ||
        items.find((m) => m.label === "models") ||
        items[items.length - 1];

      let sidebarCol = listContainer;
      let modalRow = null;
      let contentPane = null;
      for (let depth = 0; depth < 10 && sidebarCol && sidebarCol.parentElement; depth += 1) {
        const parentEl = sidebarCol.parentElement;
        const sideRect = sidebarCol.getBoundingClientRect();
        for (const sibling of parentEl.children) {
          if (
            sibling === sidebarCol ||
            sibling.id === ACCOUNTS_VIEW_ID ||
            sibling.id === MODS_VIEW_ID ||
            sibling.id === MM_VIEW_ID
          ) {
            continue;
          }
          const sibRect = sibling.getBoundingClientRect();
          if (sibRect.width > 280 && sibRect.left >= sideRect.right - 24) {
            modalRow = parentEl;
            contentPane = sibling;
            break;
          }
        }
        if (contentPane) break;
        sidebarCol = parentEl;
      }

      const browserItem = items.find((m) => m.label === "browser");
      const anchorItem = browserItem || items[items.length - 1];
      let insertAfterNode = anchorItem.btn;
      while (insertAfterNode.parentElement && insertAfterNode.parentElement !== listContainer) {
        insertAfterNode = insertAfterNode.parentElement;
      }

      const sampleBtn =
        (browserItem && getComputedStyle(browserItem.btn).backgroundColor === "rgba(0, 0, 0, 0)"
          ? browserItem.btn
          : null) || inactive.btn;
      let sampleItemNode = sampleBtn;
      while (sampleItemNode.parentElement && sampleItemNode.parentElement !== listContainer) {
        sampleItemNode = sampleItemNode.parentElement;
      }

      const allSidebarBtns = [];
      const seenSidebarBtns = new Set();
      const collectNativeBtns = (rootEl) => {
        if (!rootEl || typeof rootEl.contains !== "function") return;
        for (const el of candidates) {
          if (!(el instanceof HTMLElement) || seenSidebarBtns.has(el)) continue;
          if (!rootEl.contains(el)) continue;
          if (
            el.id === SETTINGS_TAB_ID ||
            el.id === SETTINGS_MODS_TAB_ID ||
            el.id === SETTINGS_MM_TAB_ID ||
            el.closest?.(
              `#${SETTINGS_TAB_ID}, #${SETTINGS_MODS_TAB_ID}, #${SETTINGS_MM_TAB_ID}, [data-agy-role="settings-search"]`
            )
          ) {
            continue;
          }
          const ariaLabel = String(el.getAttribute?.("aria-label") || "").trim().toLowerCase();
          if (ariaLabel === "close" || ariaLabel === "close settings" || ariaLabel === "clear search") {
            continue;
          }
          seenSidebarBtns.add(el);
          allSidebarBtns.push(el);
        }
      };
      collectNativeBtns(listContainer);
      if (sidebarCol && sidebarCol !== listContainer) {
        collectNativeBtns(sidebarCol);
      }
      if (allSidebarBtns.length === 0) {
        for (const m of items) allSidebarBtns.push(m.btn);
      }

      cachedSettingsNavInfo = {
        listContainer,
        insertAfterBtn: insertAfterNode,
        inactiveSampleBtn: sampleBtn,
        sampleItemNode,
        siblingBtns: allSidebarBtns,
        sidebarCol,
        modalRow,
        contentPane,
      };
      return cachedSettingsNavInfo;
    }
    return null;
  }

  function findSettingsNavInfo(allowFullDocScan = true) {
    if (
      cachedSettingsNavInfo &&
      cachedSettingsNavInfo.listContainer?.isConnected &&
      (!cachedSettingsNavInfo.contentPane || cachedSettingsNavInfo.contentPane.isConnected)
    ) {
      return cachedSettingsNavInfo;
    }
    cachedSettingsNavInfo = null;

    const settingsSidebar = document.querySelector("[data-testid='settings-sidebar']");
    if (settingsSidebar) {
      const sidebarMatch = scanSettingsNavInRoots([settingsSidebar]);
      if (sidebarMatch) return sidebarMatch;
    }

    const dialogs = document.querySelectorAll("[role='dialog'], [role='alertdialog']");
    if (dialogs.length > 0) {
      const dialogMatch = scanSettingsNavInRoots(Array.from(dialogs));
      if (dialogMatch) return dialogMatch;
    }
    const hasSettingsHint =
      /settings/i.test(String(window.location?.pathname || "") + String(window.location?.hash || "")) ||
      Boolean(
        document.getElementById(SETTINGS_TAB_ID) ||
          document.getElementById(SETTINGS_MODS_TAB_ID) ||
          document.getElementById(SETTINGS_MM_TAB_ID)
      );
    if (allowFullDocScan || hasSettingsHint) {
      return scanSettingsNavInRoots([document]);
    }
    return null;
  }

  let cachedAccountsListEl = null;

  function renderAccountsViewContent(force = false) {
    const view = document.getElementById(ACCOUNTS_VIEW_ID);
    if (!view) return;
    bindAccountsScrollGuard(view);
    if (isAccountsScrolling() && view.childElementCount > 0) {
      deferredAccountsRenderForce = Boolean(deferredAccountsRenderForce || force);
      if (accountsScrollRafId === null) {
        if (typeof window.requestAnimationFrame === "function") {
          accountsScrollRafId = window.requestAnimationFrame(flushDeferredAccountsRender);
        } else {
          accountsScrollRafId = setTimeout(flushDeferredAccountsRender, 64);
        }
      }
      return;
    }
    const curMode = String(latestConfig?.accountMode || "");
    const nextSig = computeAccountListSignature() + "#" + curMode + "#" + (isHideAccountPiiEnabled() ? "1" : "0");
    if (!force && nextSig === lastAccountsRenderSig && view.childElementCount > 0) {
      return;
    }
    lastAccountsRenderSig = nextSig;

    let existingList = null;
    if (view.childElementCount > 0 && view.dataset?.agyAccountMode === curMode) {
      if (cachedAccountsListEl && cachedAccountsListEl.isConnected && view.contains(cachedAccountsListEl)) {
        existingList = cachedAccountsListEl;
      } else {
        existingList = view.querySelector?.(".agy-acct-list") || null;
        cachedAccountsListEl = existingList;
      }
    }
    if (existingList && existingList.parentElement) {
      renderAccountRows(existingList.parentElement, {
        existingList,
        onMutate: (nextForce = true) => renderAccountsViewContent(nextForce),
      });
      return;
    }

    const prevScrollTop = view.scrollTop || 0;
    if (view.dataset) view.dataset.agyAccountMode = curMode;
    const nextNode = buildAccountManagerContent({
      isSetupModal: false,
      onDone: () => renderAccountsViewContent(true),
    });
    view.replaceChildren(nextNode);
    if (prevScrollTop > 0) view.scrollTop = prevScrollTop;
  }

  let modsSearchQuery = "";

  function applyModsSearchFilter(query, opts = null) {
    if (typeof query === "string") {
      modsSearchQuery = query;
    }
    const view = typeof document !== "undefined" ? document.getElementById(MODS_VIEW_ID) : null;
    if (!view) return { matched: 0, total: 0 };
    const rawQuery = String(modsSearchQuery || "").trim();
    const q = rawQuery.toLowerCase();
    const rows = Array.from(view.querySelectorAll(".agy-mod-row[data-mod-id]"));
    let matched = 0;
    let firstVisibleSeen = false;
    for (const row of rows) {
      const modId = String(row.dataset?.modId || "").toLowerCase();
      const titleText = String(row.querySelector?.(".agy-mod-title")?.textContent || "").toLowerCase();
      const descText = String(row.querySelector?.(".agy-mod-desc")?.textContent || "").toLowerCase();
      const isMatch = !q || modId.includes(q) || titleText.includes(q) || descText.includes(q);
      row.hidden = !isMatch;
      row.style.display = isMatch ? "" : "none";
      if (isMatch) {
        row.style.borderTop = firstVisibleSeen
          ? "1px solid var(--agy-m3-border, rgba(128,128,140,0.16))"
          : "none";
        firstVisibleSeen = true;
        matched += 1;
      }
    }
    const listCard = view.querySelector(".agy-mods-list");
    let emptyEl = view.querySelector('[data-agy-mods-empty="1"]');
    if (q && matched === 0 && listCard) {
      if (!emptyEl) {
        emptyEl = document.createElement("div");
        emptyEl.className = "agy-mods-empty";
        emptyEl.setAttribute("data-agy-mods-empty", "1");
        const msg = document.createElement("span");
        msg.setAttribute("data-agy-mods-empty-msg", "1");
        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "agy-bg-seg-btn agy-mods-empty-clear";
        clearBtn.textContent = "Clear filter";
        clearBtn.addEventListener("click", () => {
          applyModsSearchFilter("", { fromEmptyClear: true });
          const sbInp = document.querySelector?.(
            "input[data-settings-search='true'], input[data-testid='settings-search-input'], [data-agy-role='settings-search'] > input"
          );
          if (sbInp && modsTabActive && sbInp.value) {
            sbInp.value = "";
            try {
              sbInp.dispatchEvent(new Event("input", { bubbles: true }));
            } catch {}
          }
          const inlineInp = view.querySelector('[data-agy-mods-filter-input="1"]');
          inlineInp?.focus?.();
        });
        emptyEl.appendChild(msg);
        emptyEl.appendChild(clearBtn);
        listCard.appendChild(emptyEl);
      }
      const msgEl = emptyEl.querySelector('[data-agy-mods-empty-msg="1"]');
      if (msgEl) msgEl.textContent = `No mods match "${rawQuery}".`;
      emptyEl.hidden = false;
      emptyEl.style.display = "";
    } else if (emptyEl) {
      emptyEl.hidden = true;
      emptyEl.style.display = "none";
    }
    const countPill = view.querySelector('[data-agy-mods-count-pill="1"]');
    if (countPill) {
      if (q) {
        countPill.textContent = `${matched}/${rows.length} shown`;
      } else {
        const mods = getModsState();
        const enabledCount = MOD_DEFINITIONS.filter((def) => mods[def.id] !== false).length;
        countPill.textContent = `${enabledCount}/${MOD_DEFINITIONS.length} on`;
      }
    }
    if (!opts?.fromInlineInput) {
      const inlineInp = view.querySelector('[data-agy-mods-filter-input="1"]');
      if (inlineInp && inlineInp.value !== modsSearchQuery) {
        inlineInp.value = modsSearchQuery;
      }
    }
    const clearBtn = view.querySelector('[data-agy-mods-filter-clear="1"]');
    if (clearBtn) {
      clearBtn.hidden = !rawQuery;
      clearBtn.style.display = rawQuery ? "" : "none";
    }
    return { matched, total: rows.length };
  }

  function buildModsManagerContent() {
    const wrap = document.createElement("div");
    wrap.className = "agy-mods-container";

    const mods = getModsState();
    const enabledCount = MOD_DEFINITIONS.filter((def) => mods[def.id] !== false).length;

    const topBar = document.createElement("div");
    topBar.style.display = "flex";
    topBar.style.alignItems = "center";
    topBar.style.justifyContent = "space-between";
    topBar.style.flexWrap = "wrap";

    const titleGroup = document.createElement("div");
    titleGroup.style.display = "flex";
    titleGroup.style.flexDirection = "column";

    const hdrRow = document.createElement("div");
    hdrRow.style.display = "inline-flex";
    hdrRow.style.alignItems = "center";

    const hdr = document.createElement("div");
    hdr.className = "agy-section-title";
    hdr.style.margin = "0";
    hdr.textContent = "Mod Manager";

    const countPill = document.createElement("span");
    countPill.setAttribute("data-agy-mods-count-pill", "1");
    countPill.className = "agy-opencode-free-status";
    countPill.textContent = `${enabledCount}/${MOD_DEFINITIONS.length} on`;

    hdrRow.appendChild(hdr);
    hdrRow.appendChild(countPill);

    const sub = document.createElement("div");
    sub.className = "agy-card-sub";
    sub.style.margin = "0";
    sub.textContent = "Toggle Antigravity patches and UI mods on the fly.";

    titleGroup.appendChild(hdrRow);
    titleGroup.appendChild(sub);

    const controls = document.createElement("div");
    controls.style.display = "inline-flex";
    controls.style.alignItems = "center";
    controls.style.flexShrink = "0";

    const enableAllBtn = document.createElement("button");
    enableAllBtn.type = "button";
    enableAllBtn.className = "agy-btn-secondary";
    enableAllBtn.textContent = "Enable all";
    enableAllBtn.disabled = enabledCount === MOD_DEFINITIONS.length;
    enableAllBtn.addEventListener("click", () => {
      void applyModsState(DEFAULT_MODS);
    });

    const disableAllBtn = document.createElement("button");
    disableAllBtn.type = "button";
    disableAllBtn.className = "agy-btn-secondary";
    disableAllBtn.textContent = "Disable all";
    disableAllBtn.disabled = enabledCount === 0;
    disableAllBtn.addEventListener("click", () => {
      const allOff = {};
      for (const def of MOD_DEFINITIONS) allOff[def.id] = false;
      void applyModsState(allOff);
    });

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "agy-btn-secondary";
    resetBtn.textContent = "Reset";
    resetBtn.title = "Restore default Antigravity mod states";
    resetBtn.addEventListener("click", () => {
      void applyModsState(DEFAULT_MODS);
    });

    controls.appendChild(enableAllBtn);
    controls.appendChild(disableAllBtn);
    controls.appendChild(resetBtn);
    topBar.appendChild(titleGroup);
    topBar.appendChild(controls);
    wrap.appendChild(topBar);

    const searchRow = document.createElement("div");
    searchRow.className = "agy-mods-search-row";
    const searchIcon = document.createElement("span");
    searchIcon.className = "agy-mods-search-icon";
    searchIcon.setAttribute("aria-hidden", "true");
    searchIcon.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';
    const filterInput = document.createElement("input");
    filterInput.type = "search";
    filterInput.className = "agy-mods-search-input";
    filterInput.setAttribute("data-agy-mods-filter-input", "1");
    filterInput.setAttribute("aria-label", "Filter mods");
    filterInput.placeholder = "Filter mods by name, description, or id...";
    filterInput.value = modsSearchQuery;
    const clearSearchBtn = document.createElement("button");
    clearSearchBtn.type = "button";
    clearSearchBtn.className = "agy-mods-search-clear";
    clearSearchBtn.setAttribute("data-agy-mods-filter-clear", "1");
    clearSearchBtn.setAttribute("aria-label", "Clear mod filter");
    clearSearchBtn.textContent = "\u00d7";
    clearSearchBtn.hidden = !String(modsSearchQuery || "").trim();
    clearSearchBtn.style.display = clearSearchBtn.hidden ? "none" : "";
    filterInput.addEventListener("input", () => {
      applyModsSearchFilter(filterInput.value, { fromInlineInput: true });
    });
    filterInput.addEventListener("search", () => {
      applyModsSearchFilter(filterInput.value, { fromInlineInput: true });
    });
    filterInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        filterInput.value = "";
        applyModsSearchFilter("", { fromInlineInput: true });
      }
    });
    clearSearchBtn.addEventListener("click", () => {
      filterInput.value = "";
      applyModsSearchFilter("", { fromInlineInput: true });
      filterInput.focus?.();
    });
    searchRow.appendChild(searchIcon);
    searchRow.appendChild(filterInput);
    searchRow.appendChild(clearSearchBtn);
    wrap.appendChild(searchRow);

    const listCard = document.createElement("div");
    listCard.className = "agy-card agy-mods-list";

    MOD_DEFINITIONS.forEach((def) => {
      const row = document.createElement("div");
      row.className = "agy-mod-row";
      row.dataset.modId = def.id;

      const infoCol = document.createElement("div");
      infoCol.className = "agy-mod-info";
      const titleEl = document.createElement("div");
      titleEl.className = "agy-mod-title";
      titleEl.textContent = def.title;
      const descEl = document.createElement("div");
      descEl.className = "agy-mod-desc";
      descEl.textContent = def.description;
      infoCol.appendChild(titleEl);
      infoCol.appendChild(descEl);

      if (def.id === "orchestratorQuotaFallback") {
        const cooldownState = cachedPersonaState?.subagentQuotaCooldowns;
        const exhaustedModels = Array.isArray(cooldownState?.models) ? cooldownState.models : [];
        if (exhaustedModels.length > 0) {
          const cdBar = document.createElement("div");
          cdBar.className = "agy-quota-cooldowns-bar";
          cdBar.setAttribute("data-agy-quota-cooldowns", "1");
          for (const item of exhaustedModels.slice(0, 6)) {
            const chip = document.createElement("span");
            chip.className = "agy-quota-cooldown-chip";
            const label = String(item.rawModel || item.model || "model");
            const rem = String(item.remainingText || "");
            chip.textContent = rem ? `${label} (${rem})` : label;
            chip.title = item.reason ? `${label}: ${item.reason}` : label;
            cdBar.appendChild(chip);
          }
          const clearCdBtn = document.createElement("button");
          clearCdBtn.type = "button";
          clearCdBtn.className = "agy-quota-cooldown-clear";
          clearCdBtn.textContent = "Clear";
          clearCdBtn.title = "Clear subagent quota cooldowns";
          clearCdBtn.addEventListener("click", async () => {
            try {
              const resp = await personaApiFetch?.("/_agy/orchestrator/quota-cooldowns", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action: "clear" }),
              });
              const data = resp && resp.ok ? await resp.json().catch(() => null) : null;
              if (cachedPersonaState && data?.cooldowns) {
                cachedPersonaState.subagentQuotaCooldowns = data.cooldowns;
              }
            } catch {}
            if (modsTabActive) renderModsViewContent();
          });
          cdBar.appendChild(clearCdBtn);
          infoCol.appendChild(cdBar);
        }
      }

      const switchLabel = document.createElement("label");
      switchLabel.className = "agy-provider-switch";
      switchLabel.style.flexShrink = "0";
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.setAttribute("role", "switch");
      toggle.className = "agy-provider-toggle";
      toggle.checked = mods[def.id] !== false;
      toggle.setAttribute("aria-label", `Toggle ${def.title}`);
      toggle.setAttribute("aria-checked", toggle.checked ? "true" : "false");
      toggle.addEventListener("change", () => {
        toggle.setAttribute("aria-checked", toggle.checked ? "true" : "false");
        void setModEnabled(def.id, toggle.checked);
      });
      const track = document.createElement("span");
      track.className = "agy-provider-switch-track";
      switchLabel.appendChild(toggle);
      switchLabel.appendChild(track);

      row.appendChild(infoCol);
      row.appendChild(switchLabel);
      listCard.appendChild(row);
    });
    wrap.appendChild(listCard);
    const voiceCard = ensureVoiceAgentUi()?.buildSettingsCard?.();
    if (voiceCard) {
      wrap.appendChild(voiceCard);
    }
    const remoteMcpCard = buildRemoteMcpSettingsCard();
    if (remoteMcpCard) {
      wrap.appendChild(remoteMcpCard);
    }
    return wrap;
  }

  let remoteMcpSnapshot = null;
  let remoteMcpFullToken = "";
  let remoteMcpTokenVisible = false;
  let remoteMcpBusy = false;
  let remoteMcpFeedback = "";
  let remoteMcpFeedbackIsError = false;
  let remoteMcpCardEl = null;

  function setRemoteMcpFeedback(msg, isError = false) {
    remoteMcpFeedback = String(msg || "");
    remoteMcpFeedbackIsError = Boolean(isError);
    if (!remoteMcpCardEl) return;
    const fb = remoteMcpCardEl.querySelector?.("[data-agy-rmcp-feedback]");
    if (fb) {
      fb.textContent = remoteMcpFeedback;
      fb.classList.toggle("is-error", remoteMcpFeedbackIsError);
      fb.style.display = remoteMcpFeedback ? "" : "none";
    }
  }

  function normalizeRemoteMcpState(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const cfg = src.config && typeof src.config === "object" ? src.config : {};
    const tunnel = src.tunnel && typeof src.tunnel === "object" ? src.tunnel : {};
    const stats = src.stats && typeof src.stats === "object" ? src.stats : {};
    const running = Boolean(src.running ?? src.serverRunning ?? false);
    const port = Number(src.port ?? cfg.port ?? 0) || 0;
    const tunnelModeRaw = String(src.tunnelMode ?? tunnel.mode ?? cfg.tunnelMode ?? "cloudflare").toLowerCase();
    const tunnelMode =
      tunnelModeRaw === "custom"
        ? "custom"
        : tunnelModeRaw === "none" || tunnelModeRaw === "local"
          ? "local"
          : "cloudflare";
    const tunnelRunning = Boolean(src.tunnelRunning ?? tunnel.running ?? false);
    const tunnelUrl = String(src.tunnelUrl ?? tunnel.url ?? "").trim().replace(/\/+$/, "");
    const customUrl = String(src.customUrl ?? src.publicUrl ?? tunnel.customUrl ?? cfg.customUrl ?? "").trim();
    const localUrl = String(src.localUrl || (port ? `http://127.0.0.1:${port}` : "")).trim().replace(/\/+$/, "");
    const mcpPath = String(src.mcpPath || "/mcp").trim() || "/mcp";
    const baseUrl =
      tunnelMode === "custom" && customUrl
        ? customUrl.replace(/\/+$/, "")
        : tunnelRunning && tunnelUrl
          ? tunnelUrl
          : String(src.publicUrl || tunnelUrl || localUrl).trim().replace(/\/+$/, "");
    const connectorUrl = String(
      src.connectorUrl || (baseUrl ? (baseUrl.endsWith(mcpPath) ? baseUrl : `${baseUrl}${mcpPath}`) : "")
    ).trim();
    const activeSessions = Number(src.activeSessions ?? stats.activeSessions ?? stats.sessions ?? 0) || 0;
    const totalCalls = Number(src.totalCalls ?? stats.totalCalls ?? stats.calls ?? 0) || 0;
    const maskedToken = String(src.tokenMasked ?? src.maskedToken ?? src.tokenPreview ?? cfg.tokenMasked ?? cfg.maskedToken ?? "").trim();
    const readOnly = Boolean(src.readOnly ?? cfg.readOnly ?? false);
    const allowShell = Boolean(src.allowExec ?? src.allowShell ?? cfg.allowExec ?? cfg.allowShell ?? false);
    const rawRoots = src.allowedRoots ?? cfg.allowedRoots ?? [];
    const allowedRoots = Array.isArray(rawRoots)
      ? rawRoots.map((r) => String(r || "").trim()).filter(Boolean)
      : String(rawRoots || "")
          .split(/[\n,]+/)
          .map((r) => r.trim())
          .filter(Boolean);
    const auditLogRaw = src.recentCalls ?? src.auditLog ?? stats.recentCalls ?? [];
    const auditLog = Array.isArray(auditLogRaw) ? auditLogRaw.slice(0, 12) : [];
    const error = String(src.error ?? src.tunnelError ?? tunnel.error ?? "").trim();
    return {
      available: src.available !== false,
      running,
      port,
      tunnelMode,
      tunnelRunning,
      tunnelUrl,
      customUrl,
      localUrl,
      connectorUrl,
      activeSessions,
      totalCalls,
      maskedToken,
      readOnly,
      allowShell,
      allowedRoots,
      auditLog,
      error,
    };
  }

  async function remoteMcpRequest(apiPath, opts = {}) {
    return personaApiFetch(apiPath, opts);
  }

  async function copyTextToClipboard(text) {
    const clean = String(text || "");
    if (!clean) return false;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement("textarea");
      ta.value = clean;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body?.appendChild?.(ta);
      ta.select?.();
      const ok = Boolean(document.execCommand?.("copy"));
      ta.remove?.();
      return ok;
    } catch {
      return false;
    }
  }

  function applyRemoteMcpSnapshotToCard(card, snap) {
    if (!card || !snap) return;
    const badge = card.querySelector?.("[data-agy-rmcp-status]");
    if (badge) {
      if (!snap.available) {
        badge.textContent = "Unavailable";
        badge.dataset.state = "unavailable";
      } else if (snap.running) {
        badge.textContent = snap.port ? `Running :${snap.port}` : "Running";
        badge.dataset.state = "running";
      } else {
        badge.textContent = "Stopped";
        badge.dataset.state = "stopped";
      }
    }
    const statsEl = card.querySelector?.("[data-agy-rmcp-stats]");
    if (statsEl) {
      statsEl.textContent = `${snap.activeSessions} sessions \u00b7 ${snap.totalCalls} calls`;
    }
    const toggleBtn = card.querySelector?.("[data-agy-rmcp-toggle-btn]");
    if (toggleBtn) {
      toggleBtn.textContent = snap.running ? "Stop Server" : "Start Server";
      toggleBtn.disabled = remoteMcpBusy || !snap.available;
    }
    const modeSelect = card.querySelector?.("[data-agy-rmcp-tunnel-mode]");
    if (modeSelect && modeSelect.value !== snap.tunnelMode) {
      modeSelect.value = snap.tunnelMode;
    }
    const customRow = card.querySelector?.("[data-agy-rmcp-custom-url-row]");
    if (customRow) {
      customRow.style.display = snap.tunnelMode === "custom" ? "" : "none";
    }
    const customInput = card.querySelector?.("[data-agy-rmcp-custom-url]");
    if (customInput && document.activeElement !== customInput) {
      customInput.value = snap.customUrl;
    }
    const tunnelBtn = card.querySelector?.("[data-agy-rmcp-tunnel-btn]");
    if (tunnelBtn) {
      tunnelBtn.textContent = snap.tunnelRunning ? "Stop Tunnel" : "Start Tunnel";
      tunnelBtn.disabled = remoteMcpBusy || !snap.available || snap.tunnelMode === "local";
    }
    const connInput = card.querySelector?.("[data-agy-rmcp-connector-url]");
    if (connInput) {
      connInput.value = snap.connectorUrl || "Start server to generate connector URL";
    }
    const tokenInput = card.querySelector?.("[data-agy-rmcp-token-input]");
    if (tokenInput) {
      tokenInput.type = remoteMcpTokenVisible ? "text" : "password";
      tokenInput.value = remoteMcpTokenVisible && remoteMcpFullToken
        ? remoteMcpFullToken
        : (snap.maskedToken || "Not generated yet");
    }
    const showBtn = card.querySelector?.("[data-agy-rmcp-token-show]");
    if (showBtn) {
      showBtn.textContent = remoteMcpTokenVisible ? "Hide" : "Show";
    }
    const roToggle = card.querySelector?.("[data-agy-rmcp-readonly]");
    if (roToggle) {
      roToggle.checked = snap.readOnly;
      roToggle.setAttribute("aria-checked", snap.readOnly ? "true" : "false");
    }
    const shellToggle = card.querySelector?.("[data-agy-rmcp-shell]");
    if (shellToggle) {
      shellToggle.checked = snap.allowShell;
      shellToggle.setAttribute("aria-checked", snap.allowShell ? "true" : "false");
    }
    const rootsInput = card.querySelector?.("[data-agy-rmcp-roots]");
    if (rootsInput && document.activeElement !== rootsInput) {
      rootsInput.value = snap.allowedRoots.join("\n");
    }
    const auditEl = card.querySelector?.("[data-agy-rmcp-audit]");
    if (auditEl) {
      auditEl.innerHTML = "";
      if (snap.auditLog.length === 0) {
        const empty = document.createElement("div");
        empty.className = "agy-rmcp-audit-empty";
        empty.textContent = "No recent tool calls.";
        auditEl.appendChild(empty);
      } else {
        snap.auditLog.forEach((entry) => {
          const row = document.createElement("div");
          row.className = "agy-rmcp-audit-row";
          const tool = document.createElement("span");
          tool.className = "agy-rmcp-audit-tool";
          tool.textContent = String(entry?.tool || entry?.name || "call");
          const meta = document.createElement("span");
          meta.className = "agy-rmcp-audit-meta";
          const statusText = entry?.ok === false || entry?.error ? "err" : "ok";
          const ms = Number(entry?.durationMs ?? entry?.ms ?? 0);
          const ts = entry?.at || entry?.ts || entry?.timestamp;
          const timeStr = ts ? new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
          meta.textContent = [statusText, ms > 0 ? `${ms}ms` : "", timeStr].filter(Boolean).join(" \u00b7 ");
          row.appendChild(tool);
          row.appendChild(meta);
          auditEl.appendChild(row);
        });
      }
    }
    if (snap.error && !remoteMcpFeedback) {
      setRemoteMcpFeedback(snap.error, true);
    }
  }

  async function refreshRemoteMcpState(card = remoteMcpCardEl) {
    try {
      const data = await remoteMcpRequest("/_agy/remote-mcp/state");
      remoteMcpSnapshot = normalizeRemoteMcpState(data);
      applyRemoteMcpSnapshotToCard(card, remoteMcpSnapshot);
      return remoteMcpSnapshot;
    } catch (err) {
      const msg = err?.message || String(err);
      remoteMcpSnapshot = normalizeRemoteMcpState({ available: false, running: false, error: msg });
      applyRemoteMcpSnapshotToCard(card, remoteMcpSnapshot);
      setRemoteMcpFeedback(`Remote MCP unavailable: ${msg}`, true);
      return remoteMcpSnapshot;
    }
  }

  function buildRemoteMcpSwitchRow(labelText, descText, attrName, onChange) {
    const row = document.createElement("div");
    row.className = "agy-rmcp-toggle-row";
    const info = document.createElement("div");
    info.className = "agy-rmcp-toggle-info";
    const title = document.createElement("div");
    title.className = "agy-rmcp-toggle-title";
    title.textContent = labelText;
    const desc = document.createElement("div");
    desc.className = "agy-rmcp-toggle-desc";
    desc.textContent = descText;
    info.appendChild(title);
    info.appendChild(desc);

    const switchLabel = document.createElement("label");
    switchLabel.className = "agy-provider-switch";
    switchLabel.style.flexShrink = "0";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.setAttribute(attrName, "1");
    toggle.className = "agy-provider-toggle";
    toggle.setAttribute("aria-label", labelText);
    toggle.addEventListener("change", () => {
      toggle.setAttribute("aria-checked", toggle.checked ? "true" : "false");
      void onChange(toggle.checked);
    });
    const track = document.createElement("span");
    track.className = "agy-provider-switch-track";
    switchLabel.appendChild(toggle);
    switchLabel.appendChild(track);
    row.appendChild(info);
    row.appendChild(switchLabel);
    return row;
  }

  function buildRemoteMcpSettingsCard() {
    const card = document.createElement("div");
    card.className = "agy-card agy-rmcp-card";
    card.setAttribute("data-agy-rmcp-card", "1");
    remoteMcpCardEl = card;

    const runAction = async (fn, okMessage = "") => {
      if (remoteMcpBusy) return;
      remoteMcpBusy = true;
      setRemoteMcpFeedback("", false);
      if (remoteMcpSnapshot) applyRemoteMcpSnapshotToCard(card, remoteMcpSnapshot);
      try {
        await fn();
        await refreshRemoteMcpState(card);
        if (okMessage) setRemoteMcpFeedback(okMessage, false);
      } catch (err) {
        setRemoteMcpFeedback(err?.message || String(err), true);
      } finally {
        remoteMcpBusy = false;
        if (remoteMcpSnapshot) applyRemoteMcpSnapshotToCard(card, remoteMcpSnapshot);
      }
    };

    const header = document.createElement("div");
    header.className = "agy-rmcp-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "agy-rmcp-title-wrap";
    const titleRow = document.createElement("div");
    titleRow.className = "agy-rmcp-title-row";
    const title = document.createElement("div");
    title.className = "agy-rmcp-title";
    title.textContent = "Remote MCP";
    const badge = document.createElement("span");
    badge.className = "agy-rmcp-status-badge";
    badge.setAttribute("data-agy-rmcp-status", "1");
    badge.dataset.state = "stopped";
    badge.textContent = "Loading...";
    const stats = document.createElement("span");
    stats.className = "agy-rmcp-stats";
    stats.setAttribute("data-agy-rmcp-stats", "1");
    stats.textContent = "0 sessions \u00b7 0 calls";
    titleRow.appendChild(title);
    titleRow.appendChild(badge);
    titleRow.appendChild(stats);

    const sub = document.createElement("div");
    sub.className = "agy-rmcp-sub";
    sub.textContent = "Expose local workspace, project instructions, agy-agents, and stickers to chatgpt.com and gemini.google.com.";
    titleWrap.appendChild(titleRow);
    titleWrap.appendChild(sub);

    const headerActions = document.createElement("div");
    headerActions.className = "agy-rmcp-header-actions";
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "agy-btn-secondary";
    refreshBtn.setAttribute("data-agy-rmcp-refresh-btn", "1");
    refreshBtn.textContent = "Refresh";
    refreshBtn.addEventListener("click", () => {
      void runAction(() => Promise.resolve(), "State refreshed.");
    });
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "agy-btn-primary agy-rmcp-btn-primary";
    toggleBtn.setAttribute("data-agy-rmcp-toggle-btn", "1");
    toggleBtn.textContent = "Start Server";
    toggleBtn.addEventListener("click", () => {
      const endpoint = remoteMcpSnapshot?.running ? "/_agy/remote-mcp/stop" : "/_agy/remote-mcp/start";
      const okMsg = remoteMcpSnapshot?.running ? "Remote MCP stopped." : "Remote MCP started.";
      void runAction(() => remoteMcpRequest(endpoint, { method: "POST" }), okMsg);
    });
    headerActions.appendChild(refreshBtn);
    headerActions.appendChild(toggleBtn);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);
    card.appendChild(header);

    const tunnelSection = document.createElement("div");
    tunnelSection.className = "agy-rmcp-section";
    const tunnelLabel = document.createElement("div");
    tunnelLabel.className = "agy-rmcp-section-label";
    tunnelLabel.textContent = "Tunnel & Connector URL";
    tunnelSection.appendChild(tunnelLabel);

    const tunnelRow = document.createElement("div");
    tunnelRow.className = "agy-rmcp-row";
    const modeSelect = document.createElement("select");
    modeSelect.className = "agy-rmcp-select";
    modeSelect.setAttribute("data-agy-rmcp-tunnel-mode", "1");
    modeSelect.setAttribute("aria-label", "Tunnel mode");
    [
      { value: "cloudflare", label: "Cloudflare Quick Tunnel" },
      { value: "custom", label: "Custom HTTPS URL (holyWisp Edge)" },
      { value: "local", label: "Local Only" },
    ].forEach((opt) => {
      const o = document.createElement("option");
      o.value = opt.value;
      o.textContent = opt.label;
      modeSelect.appendChild(o);
    });
    modeSelect.addEventListener("change", () => {
      const nextMode = modeSelect.value;
      const serverMode = nextMode === "local" ? "none" : nextMode;
      void runAction(
        () => remoteMcpRequest("/_agy/remote-mcp/config", { method: "POST", body: { tunnelMode: serverMode } }),
        `Tunnel mode set to ${nextMode}.`
      );
    });
    const tunnelBtn = document.createElement("button");
    tunnelBtn.type = "button";
    tunnelBtn.className = "agy-btn-secondary";
    tunnelBtn.setAttribute("data-agy-rmcp-tunnel-btn", "1");
    tunnelBtn.textContent = "Start Tunnel";
    tunnelBtn.addEventListener("click", () => {
      if (remoteMcpSnapshot?.tunnelRunning) {
        void runAction(() => remoteMcpRequest("/_agy/remote-mcp/tunnel/stop", { method: "POST" }), "Tunnel stopped.");
        return;
      }
      const mode = modeSelect.value;
      void runAction(async () => {
        if (mode === "custom") {
          const customUrl = String(customUrlInput.value || "").trim();
          await remoteMcpRequest("/_agy/remote-mcp/config", { method: "POST", body: { tunnelMode: mode, customUrl } });
        }
        await remoteMcpRequest("/_agy/remote-mcp/tunnel/start", { method: "POST", body: { mode } });
      }, "Tunnel started.");
    });
    tunnelRow.appendChild(modeSelect);
    tunnelRow.appendChild(tunnelBtn);
    tunnelSection.appendChild(tunnelRow);

    const customUrlRow = document.createElement("div");
    customUrlRow.className = "agy-rmcp-row";
    customUrlRow.setAttribute("data-agy-rmcp-custom-url-row", "1");
    customUrlRow.style.display = "none";
    const customUrlInput = document.createElement("input");
    customUrlInput.type = "url";
    customUrlInput.className = "agy-rmcp-input";
    customUrlInput.setAttribute("data-agy-rmcp-custom-url", "1");
    customUrlInput.placeholder = "https://mcp.example.com";
    const saveUrlBtn = document.createElement("button");
    saveUrlBtn.type = "button";
    saveUrlBtn.className = "agy-btn-secondary";
    saveUrlBtn.textContent = "Save URL";
    saveUrlBtn.addEventListener("click", () => {
      void runAction(
        () => remoteMcpRequest("/_agy/remote-mcp/config", {
          method: "POST",
          body: { tunnelMode: "custom", publicUrl: String(customUrlInput.value || "").trim(), customUrl: String(customUrlInput.value || "").trim() },
        }),
        "Custom HTTPS URL saved."
      );
    });
    customUrlRow.appendChild(customUrlInput);
    customUrlRow.appendChild(saveUrlBtn);
    tunnelSection.appendChild(customUrlRow);

    const connRow = document.createElement("div");
    connRow.className = "agy-rmcp-row";
    const connInput = document.createElement("input");
    connInput.type = "text";
    connInput.readOnly = true;
    connInput.className = "agy-rmcp-input agy-rmcp-mono";
    connInput.setAttribute("data-agy-rmcp-connector-url", "1");
    connInput.setAttribute("aria-label", "Connector URL");
    connInput.value = "Start server to generate connector URL";
    const copyConnBtn = document.createElement("button");
    copyConnBtn.type = "button";
    copyConnBtn.className = "agy-btn-secondary";
    copyConnBtn.setAttribute("data-agy-rmcp-copy-url", "1");
    copyConnBtn.textContent = "Copy URL";
    copyConnBtn.addEventListener("click", () => {
      void copyTextToClipboard(remoteMcpSnapshot?.connectorUrl || "").then((ok) => {
        setRemoteMcpFeedback(ok ? "Connector URL copied." : "No connector URL to copy.", !ok);
      });
    });
    connRow.appendChild(connInput);
    connRow.appendChild(copyConnBtn);
    tunnelSection.appendChild(connRow);

    const setupSteps = document.createElement("div");
    setupSteps.className = "agy-rmcp-steps";
    setupSteps.textContent =
      "Setup: on chatgpt.com (Settings -> Connectors -> Custom MCP) or gemini.google.com (Extensions / MCP connector), paste the Connector URL (https://.../mcp) and set Authentication to Bearer Token.";
    tunnelSection.appendChild(setupSteps);
    card.appendChild(tunnelSection);

    const tokenSection = document.createElement("div");
    tokenSection.className = "agy-rmcp-section";
    const tokenLabel = document.createElement("div");
    tokenLabel.className = "agy-rmcp-section-label";
    tokenLabel.textContent = "Bearer Token";
    tokenSection.appendChild(tokenLabel);

    const tokenRow = document.createElement("div");
    tokenRow.className = "agy-rmcp-row";
    const tokenInput = document.createElement("input");
    tokenInput.type = "password";
    tokenInput.readOnly = true;
    tokenInput.className = "agy-rmcp-input agy-rmcp-mono";
    tokenInput.setAttribute("data-agy-rmcp-token-input", "1");
    tokenInput.setAttribute("aria-label", "Bearer Token");
    const showTokenBtn = document.createElement("button");
    showTokenBtn.type = "button";
    showTokenBtn.className = "agy-btn-secondary";
    showTokenBtn.setAttribute("data-agy-rmcp-token-show", "1");
    showTokenBtn.textContent = "Show";
    showTokenBtn.addEventListener("click", () => {
      if (remoteMcpTokenVisible) {
        remoteMcpTokenVisible = false;
        if (remoteMcpSnapshot) applyRemoteMcpSnapshotToCard(card, remoteMcpSnapshot);
        return;
      }
      void runAction(async () => {
        const res = await remoteMcpRequest("/_agy/remote-mcp/token");
        remoteMcpFullToken = String(res?.token || "");
        remoteMcpTokenVisible = true;
      });
    });
    const copyTokenBtn = document.createElement("button");
    copyTokenBtn.type = "button";
    copyTokenBtn.className = "agy-btn-secondary";
    copyTokenBtn.setAttribute("data-agy-rmcp-token-copy", "1");
    copyTokenBtn.textContent = "Copy";
    copyTokenBtn.addEventListener("click", () => {
      void (async () => {
        try {
          const tok = remoteMcpFullToken || String((await remoteMcpRequest("/_agy/remote-mcp/token"))?.token || "");
          remoteMcpFullToken = tok;
          const ok = await copyTextToClipboard(tok);
          setRemoteMcpFeedback(ok ? "Bearer token copied." : "Failed to copy token.", !ok);
        } catch (err) {
          setRemoteMcpFeedback(err?.message || String(err), true);
        }
      })();
    });
    const rotateTokenBtn = document.createElement("button");
    rotateTokenBtn.type = "button";
    rotateTokenBtn.className = "agy-btn-secondary";
    rotateTokenBtn.setAttribute("data-agy-rmcp-token-rotate", "1");
    rotateTokenBtn.textContent = "Rotate";
    rotateTokenBtn.addEventListener("click", () => {
      remoteMcpFullToken = "";
      remoteMcpTokenVisible = false;
      void runAction(
        () => remoteMcpRequest("/_agy/remote-mcp/rotate-token", { method: "POST" }),
        "Bearer token rotated. Update your connector settings."
      );
    });
    tokenRow.appendChild(tokenInput);
    tokenRow.appendChild(showTokenBtn);
    tokenRow.appendChild(copyTokenBtn);
    tokenRow.appendChild(rotateTokenBtn);
    tokenSection.appendChild(tokenRow);
    card.appendChild(tokenSection);

    const securitySection = document.createElement("div");
    securitySection.className = "agy-rmcp-section";
    const secLabel = document.createElement("div");
    secLabel.className = "agy-rmcp-section-label";
    secLabel.textContent = "Security Controls";
    securitySection.appendChild(secLabel);

    securitySection.appendChild(
      buildRemoteMcpSwitchRow(
        "Read-only mode",
        "Block file writes and mutating workspace tools.",
        "data-agy-rmcp-readonly",
        (checked) =>
          runAction(
            () => remoteMcpRequest("/_agy/remote-mcp/config", { method: "POST", body: { readOnly: checked } }),
            `Read-only mode ${checked ? "enabled" : "disabled"}.`
          )
      )
    );
    securitySection.appendChild(
      buildRemoteMcpSwitchRow(
        "Allow shell commands",
        "Allow connected clients to execute shell commands inside allowed roots.",
        "data-agy-rmcp-shell",
        (checked) =>
          runAction(
            () => remoteMcpRequest("/_agy/remote-mcp/config", { method: "POST", body: { allowExec: checked } }),
            `Shell commands ${checked ? "allowed" : "blocked"}.`
          )
      )
    );

    const rootsLabel = document.createElement("div");
    rootsLabel.className = "agy-rmcp-sub-label";
    rootsLabel.textContent = "Allowed workspace roots (one path per line)";
    securitySection.appendChild(rootsLabel);
    const rootsRow = document.createElement("div");
    rootsRow.className = "agy-rmcp-roots-row";
    const rootsInput = document.createElement("textarea");
    rootsInput.className = "agy-rmcp-textarea agy-rmcp-mono";
    rootsInput.rows = 2;
    rootsInput.setAttribute("data-agy-rmcp-roots", "1");
    rootsInput.placeholder = "/home/dev/src";
    const saveRootsBtn = document.createElement("button");
    saveRootsBtn.type = "button";
    saveRootsBtn.className = "agy-btn-secondary";
    saveRootsBtn.setAttribute("data-agy-rmcp-save-roots", "1");
    saveRootsBtn.textContent = "Save Roots";
    saveRootsBtn.addEventListener("click", () => {
      const allowedRoots = String(rootsInput.value || "")
        .split(/[\n,]+/)
        .map((r) => r.trim())
        .filter(Boolean);
      void runAction(
        () => remoteMcpRequest("/_agy/remote-mcp/config", { method: "POST", body: { allowedRoots } }),
        "Allowed workspace roots saved."
      );
    });
    rootsRow.appendChild(rootsInput);
    rootsRow.appendChild(saveRootsBtn);
    securitySection.appendChild(rootsRow);
    card.appendChild(securitySection);

    const toolsSection = document.createElement("div");
    toolsSection.className = "agy-rmcp-section";
    const toolsLabel = document.createElement("div");
    toolsLabel.className = "agy-rmcp-section-label";
    toolsLabel.textContent = "Built-in Tools";
    toolsSection.appendChild(toolsLabel);
    const toolsGrid = document.createElement("div");
    toolsGrid.className = "agy-rmcp-tools-grid";
    [
      { name: "workspace", desc: "Read, list, search, and optionally edit files inside allowed roots." },
      { name: "get_project_instructions", desc: "Returns AGENTS.md / rules with a once-per-project cache." },
      { name: "agy-agents", desc: "Discover and message active Antigravity threads across projects." },
      { name: "render_sticker", desc: "Resolve and return animated chat sticker metadata and URLs." },
    ].forEach((tool) => {
      const item = document.createElement("div");
      item.className = "agy-rmcp-tool-item";
      const n = document.createElement("span");
      n.className = "agy-rmcp-tool-name";
      n.textContent = tool.name;
      const d = document.createElement("span");
      d.className = "agy-rmcp-tool-desc";
      d.textContent = tool.desc;
      item.appendChild(n);
      item.appendChild(d);
      toolsGrid.appendChild(item);
    });
    toolsSection.appendChild(toolsGrid);
    card.appendChild(toolsSection);

    const auditSection = document.createElement("div");
    auditSection.className = "agy-rmcp-section";
    const auditLabel = document.createElement("div");
    auditLabel.className = "agy-rmcp-section-label";
    auditLabel.textContent = "Recent Call Audit Log";
    auditSection.appendChild(auditLabel);
    const auditEl = document.createElement("div");
    auditEl.className = "agy-rmcp-audit";
    auditEl.setAttribute("data-agy-rmcp-audit", "1");
    const empty = document.createElement("div");
    empty.className = "agy-rmcp-audit-empty";
    empty.textContent = "No recent tool calls.";
    auditEl.appendChild(empty);
    auditSection.appendChild(auditEl);
    card.appendChild(auditSection);

    const feedback = document.createElement("div");
    feedback.className = "agy-rmcp-feedback";
    feedback.setAttribute("data-agy-rmcp-feedback", "1");
    feedback.style.display = remoteMcpFeedback ? "" : "none";
    feedback.classList.toggle("is-error", remoteMcpFeedbackIsError);
    feedback.textContent = remoteMcpFeedback;
    card.appendChild(feedback);

    if (remoteMcpSnapshot) {
      applyRemoteMcpSnapshotToCard(card, remoteMcpSnapshot);
    }
    void refreshRemoteMcpState(card);
    return card;
  }

  function formatTokenmaxxingStatusSummary(st) {
    if (!st || typeof st !== "object") return "Not signed in";
    const parts = [];
    if (st.connected) {
      parts.push(st.user?.login ? `Signed in as ${st.user.login}` : "Connected");
    } else {
      parts.push("Not signed in");
    }
    if (st.timerActive) parts.push("Daemon active");
    else if (st.daemonInstalled) parts.push("Daemon installed");
    else parts.push("Daemon not installed");
    if (st.lastSyncAt) {
      const ts = new Date(st.lastSyncAt);
      if (!Number.isNaN(ts.getTime())) {
        parts.push(`Last sync ${ts.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
      }
    }
    if (Number(st.syncedSessions) > 0) {
      parts.push(`${Number(st.syncedSessions)} sessions`);
    }
    if (Number(st.syncedSpendUsd) > 0) {
      parts.push(`$${Number(st.syncedSpendUsd).toFixed(2)}`);
    }
    return parts.join(" \u00b7 ");
  }

  const DEFAULT_PERSONA_PROXY_BASE = "http://127.0.0.1:29413";
  const LOCAL_PROXY_BASE_STORAGE_KEY = "agy.localPersonaProxyBase.v1";
  let lastWorkingPersonaProxyBase = "";
  let cachedPersonaState = null;
  let personaStatePromise = null;
  let personaStateInFlightConvId = null;
  let personaMutationSeq = 0;
  let personaStateFetchGen = 0;
  let composerTriggerWriteGen = 0;

  async function resolvePersonaProxyCandidates() {
    const out = [];
    const add = (raw) => {
      if (typeof raw !== "string") return;
      const clean = raw.trim().replace(/\/+$/, "");
      if (clean && !out.includes(clean)) out.push(clean);
    };
    const addPort = (val) => {
      const p = Number(val || 0);
      if (Number.isFinite(p) && p > 0 && p <= 65535) add(`http://127.0.0.1:${p}`);
    };

    if (typeof window !== "undefined") {
      add(window.__agyPersonaProxyBase);
      addPort(window.__agyDiscoveredProxyPort);
    }
    add(lastWorkingPersonaProxyBase);
    addPort(latestStatus?.localCloudCodePort);
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        add(window.localStorage.getItem(LOCAL_PROXY_BASE_STORAGE_KEY) || "");
      }
    } catch {}
    if (!latestStatus && typeof window !== "undefined" && typeof window.agyAccountBridge?.getStatus === "function") {
      try {
        const st = await window.agyAccountBridge.getStatus();
        if (st && typeof st === "object") {
          latestStatus = st;
        }
      } catch {}
    }
    addPort(latestStatus?.localCloudCodePort);
    addPort(latestStatus?.cloudCodePort);
    add(DEFAULT_PERSONA_PROXY_BASE);
    return out;
  }

  async function personaApiFetch(apiPath, opts = {}) {
    if (typeof window !== "undefined" && typeof window.agyAccountBridge?.listProviderModels === "function") {
      try {
        const ipcRes = await window.agyAccountBridge.listProviderModels("__agy_proxy_api__", {
          apiPath,
          method: opts.method || "GET",
          body: opts.body || null,
        });
        if (ipcRes && ipcRes.__agyProxyApi === true) {
          if (!ipcRes.ok) {
            throw new Error(ipcRes.error || ipcRes.data?.error || `HTTP ${ipcRes.status || 500}`);
          }
          return ipcRes.data ?? {};
        }
      } catch (err) {
        if (err && typeof err.message === "string" && /^HTTP \d+/.test(err.message)) {
          throw err;
        }
      }
    }
    const candidates = await resolvePersonaProxyCandidates();
    if (typeof lastWorkingPersonaProxyBase === "string" && lastWorkingPersonaProxyBase) {
      const idx = candidates.indexOf(lastWorkingPersonaProxyBase);
      if (idx > 0) candidates.unshift(candidates.splice(idx, 1)[0]);
    }
    const fetchInit = {
      method: opts.method || "GET",
      headers: opts.body ? { "Content-Type": "application/json" } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    };
    if (typeof AbortSignal?.timeout === "function") {
      fetchInit.signal = AbortSignal.timeout(8000);
    }
    let resp = null;
    let lastResp = null;
    let lastErr = null;
    let usedBase = "";
    let candidateIdx = 0;
    for (const base of candidates) {
      // The first (last known good) candidate keeps the full timeout; fallbacks get a short one.
      const candidateTimeoutMs = candidateIdx === 0 ? 8000 : 2000;
      candidateIdx += 1;
      try {
        const candidateInit =
          typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
            ? { ...fetchInit, signal: AbortSignal.timeout(candidateTimeoutMs) }
            : fetchInit;
        const candidateResp = await fetch(`${base}${apiPath}`, candidateInit);
        if (candidateResp.ok) {
          resp = candidateResp;
          usedBase = base;
          break;
        }
        lastResp = candidateResp;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!resp) resp = lastResp;
    if (!resp) {
      throw lastErr || new Error("Proxy unreachable");
    }
    if (resp.ok && /^http:\/\/127\.0\.0\.1:\d+$/.test(usedBase)) {
      lastWorkingPersonaProxyBase = usedBase;
      try {
        if (typeof window !== "undefined" && window.localStorage) {
          window.localStorage.setItem(LOCAL_PROXY_BASE_STORAGE_KEY, usedBase);
        }
      } catch {}
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    return data;
  }

  const CONV_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  let lastActiveConversationId = "";

  function getActiveConversationId(anchorEl = null) {
    try {
      let cur = anchorEl || document.querySelector?.('button[data-testid="model-selector-trigger"]');
      for (let depth = 0; cur && depth < 10; depth += 1) {
        if (typeof cur.getAttribute === "function") {
          for (const attr of ["data-conv-id", "data-conversation-id", "data-cascade-id", "data-thread-id"]) {
            const val = cur.getAttribute(attr);
            if (val) {
              const m = String(val).match(CONV_UUID_RE);
              if (m) return m[0].toLowerCase();
            }
          }
          const idMatch = String(cur.id || "").match(CONV_UUID_RE);
          if (idMatch) return idMatch[0].toLowerCase();
          const tidMatch = String(cur.getAttribute("data-testid") || "").match(CONV_UUID_RE);
          if (tidMatch) return tidMatch[0].toLowerCase();
        }
        cur = cur.parentElement;
      }
      const loc = window.location;
      if (loc) {
        const raw = `${loc.pathname || ""}${loc.search || ""}${loc.hash || ""}`;
        const m = raw.match(CONV_UUID_RE);
        if (m) return m[0].toLowerCase();
      }
      const activeTab = document.querySelector?.(
        '#agy-browser-tabstrip .agy-tab--active, #agy-browser-tabstrip .agy-tab[data-active="1"], #agy-browser-tabstrip .agy-tab[data-active="true"], #agy-browser-tabstrip .agy-tab[aria-selected="true"], #agy-browser-tabstrip .agy-tab.active'
      );
      if (activeTab) {
        for (const attr of ["data-conv-id", "data-conversation-id", "data-cascade-id", "data-tab-id", "href"]) {
          const val = activeTab.getAttribute?.(attr);
          if (val) {
            const m = String(val).match(CONV_UUID_RE);
            if (m) return m[0].toLowerCase();
          }
        }
      }
      const tabStripActiveId = window.__agyTabStrip?.getState?.()?.activeId;
      if (tabStripActiveId) {
        const m = String(tabStripActiveId).match(CONV_UUID_RE);
        if (m) return m[0].toLowerCase();
      }
      const activeSidebarRow = document.querySelector?.(
        '[data-testid="conversation-row-sidebar"][aria-current="page"], [data-testid="conversation-row-sidebar"][data-active="true"], [data-testid="conversation-row-sidebar"][data-selected="true"]'
      );
      if (activeSidebarRow) {
        for (const attr of ["data-conv-id", "data-cascade-id", "data-conversation-id"]) {
          const val = activeSidebarRow.getAttribute?.(attr);
          if (val) {
            const m = String(val).match(CONV_UUID_RE);
            if (m) return m[0].toLowerCase();
          }
        }
      }
    } catch {}
    return "";
  }

  const PERSONA_STATE_CACHE_TTL_MS = 20_000;
  const PERSONA_STATE_CACHE_MAX = 64;
  const personaStateCacheByConv = new Map();

  function getCachedPersonaStateForConv(convId) {
    const key = String(convId || "").trim().toLowerCase();
    const entry = personaStateCacheByConv.get(key);
    if (!entry) return null;
    if (Date.now() - entry.at > PERSONA_STATE_CACHE_TTL_MS) {
      personaStateCacheByConv.delete(key);
      return null;
    }
    personaStateCacheByConv.delete(key);
    personaStateCacheByConv.set(key, entry);
    return entry.state;
  }

  function setCachedPersonaStateForConv(convId, st) {
    if (!st || typeof st !== "object") return;
    const key = String(convId || "").trim().toLowerCase();
    if (personaStateCacheByConv.has(key)) {
      personaStateCacheByConv.delete(key);
    } else if (personaStateCacheByConv.size >= PERSONA_STATE_CACHE_MAX) {
      const oldest = personaStateCacheByConv.keys().next().value;
      if (oldest !== undefined) personaStateCacheByConv.delete(oldest);
    }
    personaStateCacheByConv.set(key, { state: st, at: Date.now() });
  }

  const pinnedOrchestratorVariantByConv = new Map();

  function getPinnedOrchestratorVariant(convId) {
    const key = String(convId || "").trim().toLowerCase() || "__new__";
    const entry = pinnedOrchestratorVariantByConv.get(key);
    if (!entry || typeof entry !== "object") return null;
    const av = typeof entry.activeVariantId === "string" ? entry.activeVariantId.trim() : "";
    if (!av) return null;
    return {
      activeVariantId: av,
      thinkingLevel: typeof entry.thinkingLevel === "string" ? entry.thinkingLevel.trim() : "",
      updatedAtMs: Number(entry.updatedAtMs || 0),
    };
  }

  function setPinnedOrchestratorVariant(convId, activeVariantId, thinkingLevel = "") {
    const key = String(convId || "").trim().toLowerCase() || "__new__";
    const av = String(activeVariantId || "").trim();
    if (!av) {
      pinnedOrchestratorVariantByConv.delete(key);
      return null;
    }
    const entry = {
      activeVariantId: av,
      thinkingLevel: String(thinkingLevel || "").trim(),
      updatedAtMs: Date.now(),
    };
    pinnedOrchestratorVariantByConv.set(key, entry);
    return entry;
  }

  function clearPinnedOrchestratorVariant(convId) {
    const key = String(convId || "").trim().toLowerCase() || "__new__";
    pinnedOrchestratorVariantByConv.delete(key);
  }

  const LOCAL_MODEL_SWITCH_GRACE_MS = 4000;
  const lastLocalModelSwitchByConv = new Map();

  function recordLocalModelSwitch(convId, activeVariantId, thinkingLevel = "") {
    const key = String(convId || "").trim().toLowerCase() || "__new__";
    const entry = {
      activeVariantId: String(activeVariantId || "").trim(),
      thinkingLevel: String(thinkingLevel || "").trim(),
      at: Date.now(),
    };
    lastLocalModelSwitchByConv.set(key, entry);
    return entry;
  }

  function getFreshLocalModelSwitch(convId) {
    const key = String(convId || "").trim().toLowerCase() || "__new__";
    const entry = lastLocalModelSwitchByConv.get(key);
    if (!entry || typeof entry !== "object") return null;
    if (Date.now() - Number(entry.at || 0) >= LOCAL_MODEL_SWITCH_GRACE_MS) {
      lastLocalModelSwitchByConv.delete(key);
      return null;
    }
    return entry;
  }

  function overlayHostPersonaConfig(st, convId, hostCfg) {
    if (!st || typeof st !== "object" || !hostCfg?.personaMod || typeof hostCfg.personaMod !== "object") {
      return st;
    }
    const out = { ...st };
    const pm = hostCfg.personaMod;
    const hostTvMap =
      pm.threadVariants && typeof pm.threadVariants === "object" && !Array.isArray(pm.threadVariants)
        ? pm.threadVariants
        : {};
    const stTvMap =
      st.threadVariants && typeof st.threadVariants === "object" && !Array.isArray(st.threadVariants)
        ? st.threadVariants
        : {};
    const mergedTvMap = { ...hostTvMap };
    for (const [k, sv] of Object.entries(stTvMap)) {
      if (!sv || typeof sv !== "object") continue;
      const hv = mergedTvMap[k];
      const sTs = Number(sv.updatedAtMs || 0);
      const hTs = Number(hv?.updatedAtMs || 0);
      if (!hv || sTs >= hTs) {
        mergedTvMap[k] = sv;
      }
    }
    const cid = String(convId || "").trim().toLowerCase();
    if (cid) {
      const tv = hostTvMap[cid] && typeof hostTvMap[cid] === "object" ? hostTvMap[cid] : null;
      const hostTs = Number(tv?.updatedAtMs || 0);
      const stTs = Number(st.threadUpdatedAtMs || stTvMap[cid]?.updatedAtMs || 0);
      const stHasAuthoritative =
        Boolean(st.conversationId) &&
        (Boolean(String(st.activeVariantId || "").trim()) || stTs > 0 || Object.prototype.hasOwnProperty.call(st, "threadUpdatedAtMs"));
      out.conversationId = cid;
      out.threadVariants = mergedTvMap;
      if (tv && hostTs > stTs) {
        out.activeVariantId = typeof tv.activeVariantId === "string" ? tv.activeVariantId.trim() : "";
        out.thinkingLevel = typeof tv.thinkingLevel === "string" ? tv.thinkingLevel.trim() : "";
        out.threadUpdatedAtMs = hostTs;
      } else if (!stHasAuthoritative) {
        out.activeVariantId = typeof tv?.activeVariantId === "string" ? tv.activeVariantId.trim() : "";
        out.thinkingLevel = typeof tv?.thinkingLevel === "string" ? tv.thinkingLevel.trim() : "";
        out.threadUpdatedAtMs = hostTs;
      }
      const pinned = typeof getPinnedOrchestratorVariant === "function" ? getPinnedOrchestratorVariant(cid) : null;
      if (String(out.activeVariantId || "").trim()) {
        if (typeof setPinnedOrchestratorVariant === "function") {
          setPinnedOrchestratorVariant(cid, out.activeVariantId, out.thinkingLevel || "");
        }
      } else if (pinned && (!Math.max(hostTs, stTs) || pinned.updatedAtMs >= Math.max(hostTs, stTs))) {
        out.activeVariantId = pinned.activeVariantId;
        out.thinkingLevel = pinned.thinkingLevel;
      }
    } else {
      const rawPending =
        pm.pendingNewThreadVariant && typeof pm.pendingNewThreadVariant === "object"
          ? pm.pendingNewThreadVariant
          : null;
      const pendingAgeMs = rawPending ? Date.now() - Number(rawPending.updatedAtMs || 0) : Infinity;
      const hasFreshPending =
        rawPending &&
        typeof rawPending.activeVariantId === "string" &&
        rawPending.activeVariantId.trim() &&
        pendingAgeMs >= 0 &&
        pendingAgeMs < 10 * 60_000;
      const hostPendingTs = hasFreshPending ? Number(rawPending.updatedAtMs || 0) : 0;
      const stPendingTs = Number(st.threadUpdatedAtMs || st.pendingNewThreadVariant?.updatedAtMs || 0);
      out.threadVariants = mergedTvMap;
      if (hasFreshPending && hostPendingTs > stPendingTs) {
        out.activeVariantId = rawPending.activeVariantId.trim();
        out.thinkingLevel = typeof rawPending.thinkingLevel === "string" ? rawPending.thinkingLevel.trim() : "";
        out.threadUpdatedAtMs = hostPendingTs;
      } else if (!String(st.activeVariantId || "").trim() && !Object.prototype.hasOwnProperty.call(st, "threadUpdatedAtMs") && typeof pm.activeVariantId === "string") {
        out.activeVariantId = pm.activeVariantId.trim();
        if (typeof pm.thinkingLevel === "string") {
          out.thinkingLevel = pm.thinkingLevel.trim();
        }
      }
      const pinned = typeof getPinnedOrchestratorVariant === "function" ? getPinnedOrchestratorVariant("") : null;
      if (String(out.activeVariantId || "").trim()) {
        if (typeof setPinnedOrchestratorVariant === "function") {
          setPinnedOrchestratorVariant("", out.activeVariantId, out.thinkingLevel || "");
        }
      } else if (pinned && (!Math.max(hostPendingTs, stPendingTs) || pinned.updatedAtMs >= Math.max(hostPendingTs, stPendingTs))) {
        out.activeVariantId = pinned.activeVariantId;
        out.thinkingLevel = pinned.thinkingLevel;
      }
    }
    if (pm.personaBaseModels && typeof pm.personaBaseModels === "object" && !Array.isArray(pm.personaBaseModels)) {
      out.personaBaseModels = { ...(out.personaBaseModels || {}), ...pm.personaBaseModels };
    }
    const localSwitch = typeof getFreshLocalModelSwitch === "function" ? getFreshLocalModelSwitch(cid) : null;
    if (localSwitch) {
      out.activeVariantId = localSwitch.activeVariantId;
      out.thinkingLevel = localSwitch.thinkingLevel;
      out.threadUpdatedAtMs = Math.max(Number(out.threadUpdatedAtMs || 0), localSwitch.at);
    }
    return out;
  }

  async function refreshPersonaStateCache(convIdOverride = null) {
    const startSeq = personaMutationSeq;
    const myFetchGen = typeof personaStateFetchGen === "number" ? (personaStateFetchGen += 1) : 0;
    try {
      const convId =
        typeof convIdOverride === "string" ? convIdOverride.trim().toLowerCase() : getActiveConversationId();
      const prevConvKey = String(cachedPersonaState?.conversationId || "").trim().toLowerCase();
      lastActiveConversationId = convId;
      if (!cachedPersonaState || prevConvKey !== convId) {
        const hit = getCachedPersonaStateForConv(convId);
        if (hit) {
          cachedPersonaState = hit;
          syncComposerModelTriggerLabel(
            typeof composerTriggerWriteGen === "number" ? { generation: ++composerTriggerWriteGen } : null
          );
        }
      }
      const qs = convId ? `?conversationId=${encodeURIComponent(convId)}` : "";
      const [st, hostCfg] = await Promise.all([
        personaApiFetch(`/_agy/persona/state${qs}`),
        typeof window.agyAccountBridge?.getConfig === "function"
          ? Promise.resolve(window.agyAccountBridge.getConfig()).catch(() => latestConfig)
          : Promise.resolve(latestConfig),
      ]);
      if (
        personaMutationSeq !== startSeq ||
        (typeof personaStateFetchGen === "number" && myFetchGen !== personaStateFetchGen)
      ) {
        if (st && typeof st === "object" && Array.isArray(st.accounts)) {
          mergeMinimaxAccountState(st);
        }
        return cachedPersonaState;
      }
      if (hostCfg && typeof hostCfg === "object") {
        latestConfig = hostCfg;
      }
      const merged = overlayHostPersonaConfig(st, convId, hostCfg);
      setCachedPersonaStateForConv(convId, merged);
      const liveConvId = getActiveConversationId();
      if (liveConvId === convId || (!liveConvId && convId === lastActiveConversationId)) {
        cachedPersonaState = merged;
        syncComposerModelTriggerLabel(
          typeof composerTriggerWriteGen === "number" ? { generation: ++composerTriggerWriteGen } : null
        );
      }
      void orchestratorModelRolesPatch?.syncSwarmPersonaCustomModels?.(merged);
      return merged;
    } catch {
      return cachedPersonaState;
    }
  }

  function ensurePersonaStateLoaded() {
    const convId = getActiveConversationId();
    if (cachedPersonaState && convId === lastActiveConversationId) {
      return Promise.resolve(cachedPersonaState);
    }
    if (!personaStatePromise || personaStateInFlightConvId !== convId) {
      personaStateInFlightConvId = convId;
      const p = refreshPersonaStateCache(convId).finally(() => {
        if (personaStatePromise === p) {
          personaStatePromise = null;
          personaStateInFlightConvId = null;
        }
      });
      personaStatePromise = p;
    }
    return personaStatePromise;
  }

  function getPersonaChosenBase(state, personaId) {
    const map = state?.personaBaseModels && typeof state.personaBaseModels === "object" ? state.personaBaseModels : {};
    if (map[personaId]) return map[personaId];
    const persona = Array.isArray(state?.personas)
      ? state.personas.find((p) => String(p?.id || "").trim().toLowerCase() === String(personaId || "").trim().toLowerCase())
      : null;
    if (persona?.defaultBaseModel) return persona.defaultBaseModel;
    return "minimax:MiniMax-M4";
  }

  function getPersonaBaseLabel(state, baseValue) {
    const raw = String(baseValue || "").trim();
    if (raw === "native") return "Native Agent";
    const provMatch = raw.match(/^(claude|aistudio|geminiweb|opencode|freebuff|chatgpt):(.*)$/i);
    if (provMatch) {
      const pid = provMatch[1].toLowerCase();
      const mId = provMatch[2].trim();
      if (pid === "freebuff" || pid === "opencode") {
        const fromPersona = pid === "freebuff"
          ? (Array.isArray(state?.freebuffAllModels)
              ? state.freebuffAllModels
              : Array.isArray(state?.providers?.freebuff?.allModels)
                ? state.providers.freebuff.allModels
                : [])
          : (Array.isArray(state?.opencodeAllModels)
              ? state.opencodeAllModels
              : Array.isArray(state?.providers?.opencode?.allModels)
                ? state.providers.opencode.allModels
                : []);
        const hit = fromPersona.find((m) => String(m?.id || m?.key || "").toLowerCase() === mId.toLowerCase());
        if (hit?.displayName) return hit.displayName;
        if (hit?.name) return hit.name;
        if (hit?.label) return hit.label;
      }
      return getProviderModelLabel(pid, mId);
    }
    const modelId = raw.replace(/^minimax:/i, "");
    const found = (state?.catalog || []).find((m) => String(m?.id || "").toLowerCase() === modelId.toLowerCase());
    if (found?.label) return found.label;
    return humanizeModelId("minimax", modelId);
  }

  async function savePersonaConfigPatch(patch) {
    const mySeq = (personaMutationSeq += 1);
    if (typeof personaStateFetchGen === "number") personaStateFetchGen += 1;
    const body = patch && typeof patch === "object" ? { ...patch } : {};
    if (
      body.conversationId === undefined &&
      (Object.prototype.hasOwnProperty.call(body, "activeVariantId") ||
        Object.prototype.hasOwnProperty.call(body, "thinkingLevel"))
    ) {
      const convId = getActiveConversationId();
      if (convId) body.conversationId = convId;
    }
    const optimisticConvId = String(body.conversationId || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(body, "activeVariantId")) {
      const nextAv = String(body.activeVariantId || "").trim();
      if (nextAv) {
        if (typeof setPinnedOrchestratorVariant === "function") {
          const nextTl = Object.prototype.hasOwnProperty.call(body, "thinkingLevel")
            ? String(body.thinkingLevel || "").trim()
            : cachedPersonaState?.thinkingLevel || "";
          setPinnedOrchestratorVariant(optimisticConvId, nextAv, nextTl);
        }
      } else if (typeof clearPinnedOrchestratorVariant === "function") {
        clearPinnedOrchestratorVariant(optimisticConvId);
      }
    }
    const prevPersonaState = cachedPersonaState;
    const prevActiveConversationId = lastActiveConversationId;
    const hasOptimisticUpdate = Boolean(
      cachedPersonaState &&
      (Object.prototype.hasOwnProperty.call(body, "activeVariantId") ||
        Object.prototype.hasOwnProperty.call(body, "thinkingLevel") ||
        (body.personaBaseModels && typeof body.personaBaseModels === "object" && !Array.isArray(body.personaBaseModels)))
    );
    if (hasOptimisticUpdate) {
      const switchAt = Date.now();
      const nextAv = Object.prototype.hasOwnProperty.call(body, "activeVariantId")
        ? String(body.activeVariantId || "").trim()
        : cachedPersonaState.activeVariantId || "";
      const nextTl = Object.prototype.hasOwnProperty.call(body, "thinkingLevel")
        ? String(body.thinkingLevel || "").trim()
        : cachedPersonaState.thinkingLevel || "";
      if (
        Object.prototype.hasOwnProperty.call(body, "activeVariantId") ||
        Object.prototype.hasOwnProperty.call(body, "thinkingLevel")
      ) {
        recordLocalModelSwitch(optimisticConvId, nextAv, nextTl);
      }
      const mergedBaseModels =
        body.personaBaseModels && typeof body.personaBaseModels === "object" && !Array.isArray(body.personaBaseModels)
          ? { ...(cachedPersonaState.personaBaseModels || {}), ...body.personaBaseModels }
          : cachedPersonaState.personaBaseModels;
      const nextTvMap =
        cachedPersonaState.threadVariants && typeof cachedPersonaState.threadVariants === "object"
          ? { ...cachedPersonaState.threadVariants }
          : {};
      if (optimisticConvId && (Object.prototype.hasOwnProperty.call(body, "activeVariantId") || Object.prototype.hasOwnProperty.call(body, "thinkingLevel"))) {
        nextTvMap[optimisticConvId] = { activeVariantId: nextAv, thinkingLevel: nextTl, updatedAtMs: switchAt };
      }
      if (optimisticConvId && latestConfig?.personaMod && typeof latestConfig.personaMod === "object") {
        const cfgTv =
          latestConfig.personaMod.threadVariants && typeof latestConfig.personaMod.threadVariants === "object"
            ? { ...latestConfig.personaMod.threadVariants }
            : {};
        cfgTv[optimisticConvId] = { activeVariantId: nextAv, thinkingLevel: nextTl, updatedAtMs: switchAt };
        latestConfig = {
          ...latestConfig,
          personaMod: { ...latestConfig.personaMod, threadVariants: cfgTv },
        };
      }
      const nextOpt = {
        ...cachedPersonaState,
        conversationId: optimisticConvId,
        activeVariantId: nextAv,
        thinkingLevel: nextTl,
        threadUpdatedAtMs: switchAt,
        threadVariants: nextTvMap,
        ...(mergedBaseModels !== undefined ? { personaBaseModels: mergedBaseModels } : {}),
      };
      cachedPersonaState = nextOpt;
      lastActiveConversationId = optimisticConvId;
      setCachedPersonaStateForConv(optimisticConvId, nextOpt);
      syncComposerModelTriggerLabel(
        typeof composerTriggerWriteGen === "number" ? { generation: ++composerTriggerWriteGen } : null
      );
      if (typeof enhanceOpenModelDropdown === "function") {
        enhanceOpenModelDropdown(true);
      }
    }
    let st;
    try {
      st = await personaApiFetch("/_agy/persona/config", { method: "POST", body });
    } catch (err) {
      if (hasOptimisticUpdate && mySeq === personaMutationSeq) {
        cachedPersonaState = prevPersonaState;
        lastActiveConversationId = prevActiveConversationId;
        if (prevPersonaState) {
          setCachedPersonaStateForConv(prevActiveConversationId, prevPersonaState);
        }
        syncComposerModelTriggerLabel(
          typeof composerTriggerWriteGen === "number" ? { generation: ++composerTriggerWriteGen } : null
        );
        if (typeof enhanceOpenModelDropdown === "function") {
          enhanceOpenModelDropdown(true);
        }
      }
      throw err;
    }
    const savedConvId = typeof st?.conversationId === "string" ? st.conversationId.trim().toLowerCase() : String(body.conversationId || "").trim().toLowerCase();
    let finalState = st;
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      const remotePatch = { ...body };
      if (
        savedConvId &&
        (Object.prototype.hasOwnProperty.call(body, "activeVariantId") ||
          Object.prototype.hasOwnProperty.call(body, "thinkingLevel"))
      ) {
        const prevMap =
          latestConfig?.personaMod?.threadVariants &&
          typeof latestConfig.personaMod.threadVariants === "object" &&
          !Array.isArray(latestConfig.personaMod.threadVariants)
            ? latestConfig.personaMod.threadVariants
            : {};
        const nextThreads = { ...prevMap };
        const nextVariant =
          typeof st?.activeVariantId === "string"
            ? st.activeVariantId.trim()
            : typeof body.activeVariantId === "string"
              ? body.activeVariantId.trim()
              : "";
        const nextThinking =
          typeof st?.thinkingLevel === "string"
            ? st.thinkingLevel.trim()
            : typeof body.thinkingLevel === "string"
              ? body.thinkingLevel.trim()
              : "";
        if (!nextVariant) {
          // Keep a timestamped empty tombstone so stale local/remote MiniMax entries cannot resurrect it.
          nextThreads[savedConvId] = {
            activeVariantId: "",
            thinkingLevel: "",
            updatedAtMs: Date.now(),
          };
        } else {
          nextThreads[savedConvId] = {
            activeVariantId: nextVariant,
            thinkingLevel: nextThinking,
            updatedAtMs: Date.now(),
          };
        }
        remotePatch.threadVariants = nextThreads;
        delete remotePatch.conversationId;
        delete remotePatch.activeVariantId;
        delete remotePatch.thinkingLevel;
      } else if (
        !savedConvId &&
        (Object.prototype.hasOwnProperty.call(body, "activeVariantId") ||
          Object.prototype.hasOwnProperty.call(body, "thinkingLevel"))
      ) {
        const nextVariant =
          typeof st?.activeVariantId === "string"
            ? st.activeVariantId.trim()
            : typeof body.activeVariantId === "string"
              ? body.activeVariantId.trim()
              : "";
        const nextThinking =
          typeof st?.thinkingLevel === "string"
            ? st.thinkingLevel.trim()
            : typeof body.thinkingLevel === "string"
              ? body.thinkingLevel.trim()
              : "";
        remotePatch.activeVariantId = "";
        remotePatch.thinkingLevel = "";
        remotePatch.pendingNewThreadVariant = nextVariant
          ? { activeVariantId: nextVariant, thinkingLevel: nextThinking, updatedAtMs: Date.now() }
          : null;
      }
      const savedCfg = await Promise.resolve(window.agyAccountBridge.saveConfig({ personaMod: remotePatch })).catch(() => null);
      if (savedCfg && typeof savedCfg === "object") {
        latestConfig = savedCfg;
        finalState = overlayHostPersonaConfig(st, savedConvId, savedCfg);
        if (
          typeof st?.activeVariantId === "string" &&
          st.activeVariantId.trim() &&
          !String(finalState?.activeVariantId || "").trim()
        ) {
          finalState = { ...finalState, activeVariantId: st.activeVariantId.trim() };
        }
      }
    }
    if (mySeq !== personaMutationSeq || getActiveConversationId() !== savedConvId) {
      return cachedPersonaState;
    }
    cachedPersonaState = finalState;
    personaStateCacheByConv.delete(savedConvId);
    setCachedPersonaStateForConv(savedConvId, finalState);
    if (typeof finalState?.conversationId === "string") {
      lastActiveConversationId = finalState.conversationId;
    }
    syncComposerModelTriggerLabel(
      typeof composerTriggerWriteGen === "number" ? { generation: ++composerTriggerWriteGen } : null
    );
    if (typeof enhanceOpenModelDropdown === "function") {
      enhanceOpenModelDropdown(true);
    }
    void orchestratorModelRolesPatch?.syncSwarmPersonaCustomModels?.(finalState);
    return finalState;
  }

  function populateBaseModelSelect(selectEl, state, selectedBase) {
    selectEl.innerHTML = "";
    const catalog = Array.isArray(state?.catalog) && state.catalog.length > 0
      ? state.catalog.filter((m) => m && m.id && m.id !== "MiniMax-M4-Highspeed")
      : [
          { id: "MiniMax-M4", label: "MiniMax M4" },
          { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash" },
          { id: "MiniMax-M3", label: "MiniMax M3" },
          { id: "DeepSeek-Flash", label: "DeepSeek Flash" },
          { id: "MiniMax-M2.7", label: "MiniMax M2.7" },
          { id: "MiniMax-M2.5", label: "MiniMax M2.5" },
        ];
    for (const m of catalog) {
      const opt = document.createElement("option");
      opt.value = `minimax:${m.id}`;
      opt.textContent = m.label || humanizeModelId("minimax", m.id);
      selectEl.appendChild(opt);
    }

    const extraProviders = [
      ["claude", "Claude"],
      ["chatgpt", "ChatGPT"],
      ["aistudio", "AI Studio"],
      ["geminiweb", "Gemini Web"],
      ["opencode", "OpenCode"],
    ];
    for (const [pid, groupTitle] of extraProviders) {
      const pModels = getConnectedProviderModels(pid);
      if (!pModels.length) continue;
      const limit = pid === "opencode" ? 24 : pModels.length;
      const parentContainer =
        typeof document.createElement === "function" ? document.createElement("optgroup") : selectEl;
      if (parentContainer !== selectEl) {
        parentContainer.label = groupTitle;
      }
      for (const m of pModels.slice(0, limit)) {
        if (!m || !m.id) continue;
        const opt = document.createElement("option");
        opt.value = `${pid}:${m.id}`;
        opt.textContent = m.label || m.name || humanizeModelId(pid, m.id);
        parentContainer.appendChild(opt);
      }
      if (parentContainer !== selectEl && (parentContainer.children?.length || 0) > 0) {
        selectEl.appendChild(parentContainer);
      }
    }

    const chosen = selectedBase || "minimax:MiniMax-M4";
    const exists = Array.from(selectEl.options || []).some((o) => o.value === chosen);
    if (!exists && chosen) {
      const customOpt = document.createElement("option");
      customOpt.value = chosen;
      customOpt.textContent = getPersonaBaseLabel(state, chosen);
      selectEl.appendChild(customOpt);
    }
    selectEl.value = chosen;
  }

  const MINIMAX_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="minimax" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" class="shrink-0 select-none" style="display:block;width:14px;height:14px;">' +
    '<defs><linearGradient id="agy-mm-g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="#ff6b6b"/><stop offset="50%" stop-color="#e23b7c"/><stop offset="100%" stop-color="#7c3aed"/>' +
    "</linearGradient></defs>" +
    '<rect x="0.5" y="0.5" width="23" height="23" rx="5" fill="#000000"/>' +
    '<rect x="3.5" y="9" width="2.4" height="6" rx="1.2" fill="url(#agy-mm-g)"/>' +
    '<rect x="7.1" y="6" width="2.4" height="12" rx="1.2" fill="url(#agy-mm-g)"/>' +
    '<rect x="10.7" y="8" width="2.4" height="8" rx="1.2" fill="url(#agy-mm-g)"/>' +
    '<rect x="14.3" y="4.5" width="2.4" height="15" rx="1.2" fill="url(#agy-mm-g)"/>' +
    '<rect x="17.9" y="8.5" width="2.4" height="7" rx="1.2" fill="url(#agy-mm-g)"/>' +
    "</svg>";

  const KALI_LOGO_DATA_URI =
    "data:image/webp;base64,UklGRjQGAABXRUJQVlA4WAoAAAAQAAAAIwAAIwAAQUxQSMoCAAABoGjbtilJ2ufecNm2rUTZtq22bdu2bdu2bZtpR8S79+xGqP4gIiYAmQ12fHwUDACxZgcYbN8CKxaAFEwE0Re3wKL13FGQAolYg1nJddjvB/6+J2xBDEaVIoQr0m+QfPGjebAFEEQemYAwllMDPnDW06/1hcnP4OyG9kBpGZ3/ZNfry156MArJC5O1rBPafU5t+PH6S+76/o+Pz4HN71HWDMaRTCV/v++onfcu41dfbofNZ1SSnIHLWfnheetmz/vg/tv45WdFMHkczjS3oMvXdy3fvtPKhVsWr3+26YdX20Nyu59JXgqUfLN1y767r5i/dvFZbPj9FhjJ6U06Vg4Gdv160V7777Vq3v6/3fttbfmRsDndx1SKtyKEi56fe/BeOy874LID7mmqKl8Mm8usJjr+1BIGT1+15q53fqqq01SgDd8MgMkBRadff8sKiEHndz93zBoEz8ch2QRZLUpqfOBV/8ckL8kFxlprAMBiI70ya5q7w2TL1eI0BllU/XtxSAFEzP0MMtHz3XBBIOjwMV0mxwsQsrYQIRRVUf/n+UNnCCC5iLFWABhsplN651k5CeN2nW2yWYOM4ZbtIziDSUd6z28eSisPg/mfEaDlxF0vfOC1z3/864XOeIz86d40VcmAVf1gAIGZecP3jv9XNg5El6N37Yoz6b1TZf1gGAhGP6ukOuecd6w+ZUZbiMWh9CTTvAcCYHYNfeCV2fWv6zuhtIlKBvx1ACwQfY8pZY7qvONOuIYBfcDfS2AA9Kyhc857r6rqvXNKXY2bmHTKrxe07d25TVwiVyaVuQefHzkU3T+hNt46tWj6lClTJo1Aj+WHXfbA61/9VlZRWfbLp89etmdxtxjQ94TjFw8tmlBSPG7EwE6QaPN23QeOnTRz3vxZk8b079gyJoAIILF4IhELC7KbUCgUCoetILNYK8gqgIggV5EMeQJWUDggRAMAAJARAJ0BKiQAJAA+bSiSRaQiIZcd/ZhABsS2AGKD/j3TkMuHO6uSh82c5rbAeYD9Gv2O9Wb2AeTl1gHoJ/pL6ZnsXfuH6Pl2p/Wug/WB2BVGNIDSBfAOfNzY/SvsD/yz+xek77B/Qt/TcUw8fT6XPzuqPrZ3u+/1c8GplrlKli+SEHkcTtCxv8x29y8c0L0qJzxlxuoAAP71sUChI54yPcXyuxBLTLRja41uuq1NbgH4srDYQoYtQaRgkU+zg/d/pOw+sJUvjlh+ztPDq/Tzihw8+VNGRu+hoQ7y9tSbpke2emGa/443v/kc4gxIUm8vWhj45PM2nkHh8y9Ca56HU2Dak4j7k6BqpFRJ0dc6CHO0vSlPf8FID+0FKGSKVyV0SBRg+ASi+xwjaRUVQ9Yir5Hx9ab7dbtkWb1MYBr4YD8Itv/6BxtMbGNzdkDt+nLbhQQocj7C5ON+ps0HifYQxVNWeVP/YwOgHg12NIb9pmRF4rzOQ+ndQIs/W2GLiEyB17yNkKIqrb/tlIqtfuUyfywfiG8TlaUScqk48yrmdptPqWvtBnWfT65WElolSHbwTRm4RaXNjZo9jdhLnVweneBTn77Jek5gXNzTZhOEWzDMT2rsBmoVLxQovTVY631d2Qi0w9wVbGjjzr3AlOOHGrU+nzjEeNAIsMvgkpf0hDsYwjTpn0zbyPZ+4hcTjzAGR1/oCqikAwk2LMThyGNT5nL0yS5EuPfigTtAl8CTgCc9ATs3KZkuxgT4XMzeVdO6HXwp5hezv8ccX0rtPVuGwP/A2azs0Hf7t0hf5hmIemiTJRKQlH9i/4u4fYobzn5btPXsxk7gARZyAR3FVGLp0VP/nZWXYsB7CDbWn/4kQex4/CMPLMuQMLhzYeojRn/3h+GCt0Ar+L9Pn7118X45WfNgrNeO7uAs8wF/ohhkLBTjXxl/1rf7fef88rHYyWMYAbB3flhT2ccF1dZ+y6o+//ks8m8Bd3oSd0o+WR+J3RrMYpYqVaHX5yL8MgxEgM+KfhfvSBcBtnHe/n0iJjklpbTuaJcZSzEhyhcW9LnEPEILklmsdon+BH3zgzIw33h/z//7Qffgn/17K6hrZKCJpT0YAAAA";
  const KALI_LOGO_SVG =
    `<img src="${KALI_LOGO_DATA_URI}" data-icon="" data-agy-model-logo="kali" aria-hidden="true" alt="" width="14" height="14" draggable="false" class="shrink-0 select-none" style="display:block;width:14px;height:14px;object-fit:contain;" />`;

  const CLAUDE_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="claude" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="#d97757" class="shrink-0 select-none agy-claude-logo" style="display:block;width:14px;height:14px;color:#d97757;">' +
    '<path d="M4.71 15.96l4.72-2.65.08-.23-.08-.13h-.23l-.79-.05-2.69-.07-2.34-.1-2.26-.12-.57-.12-.53-.71.05-.35.48-.32.69.06 1.52.1 2.28.16 1.65.1 2.45.25h.39l.05-.16-.13-.1-.1-.09L7.2 9.48 4.65 7.79l-1.33-.97-.72-.49-.36-.46-.16-1 .65-.72.88.06.22.06.89.68 1.9 1.47 2.48 1.83.36.3.15-.1-.02-.08-.16-.27-1.35-2.44-1.44-2.48-.64-1.03-.17-.62c-.06-.25-.1-.47-.1-.73l.75-1.01.41-.13.99.13.42.36.62 1.41 1 2.22 1.55 3.02.45.9.24.83.09.25h.16v-.15l.13-1.7.24-2.1.23-2.69.08-.76.37-.9.74-.49.58.28.48.68-.07.44-.28 1.85-.56 2.9-.36 1.94h.21l.24-.24.98-1.3 1.65-2.06.73-.82.85-.9.54-.43h1.03l.76 1.13-.34 1.16-1.06 1.35-.88 1.14-1.26 1.7-.79 1.36.07.11.19-.02 2.85-.61 1.54-.28 1.84-.31.83.39.09.4-.33.81-1.97.48-2.31.46-3.44.81-.04.03.05.06 1.55.15.66.03h1.62l3.02.22.79.52.47.64-.08.48-1.21.62-1.64-.39-3.82-.91-1.31-.33h-.18v.11l1.09 1.07 2 1.81 2.51 2.33.13.58-.32.45-.34-.05-2.2-1.66-.85-.74-1.93-1.62h-.13v.17l.44.65 2.35 3.53.12 1.08-.17.35-.61.21-.67-.12-1.37-1.93-1.42-2.17-1.14-1.95-.14.08-.68 7.26-.32.37-.73.28-.61-.46-.32-.75.32-1.48.39-1.93.32-1.53.28-1.9.17-.63-.01-.04-.14.02-1.44 1.98-2.19 2.96-1.73 1.85-.41.17-.72-.37.07-.66.4-.59 2.4-3.05 1.44-1.89.94-1.09-.01-.16h-.06L6.3 18.23l-1.14.15-.49-.46.06-.75.23-.24 1.92-1.32z"/>' +
    "</svg>";

  const AISTUDIO_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="gemini" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" class="shrink-0 select-none agy-gemini-logo" style="display:block;width:14px;height:14px;">' +
    '<defs><linearGradient id="agy-ais-g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="#4285f4"/><stop offset="100%" stop-color="#9b72cb"/>' +
    "</linearGradient></defs>" +
    '<path d="M12 2c.7 5.2 4.8 9.3 10 10-5.2.7-9.3 4.8-10 10-.7-5.2-4.8-9.3-10-10 5.2-.7 9.3-4.8 10-10Z" fill="url(#agy-ais-g)"/>' +
    "</svg>";

const OPENCODE_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"opencode\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"#8b5cf6\" fill-rule=\"evenodd\" class=\"shrink-0 select-none agy-opencode-logo\" style=\"display:block;width:14px;height:14px;color:#8b5cf6;\"><path d=\"M16 6H8v12h8V6zm4 16H4V2h16v20z\"></path></svg>";

  const OPENAI_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="chatgpt" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="#10a37f" class="shrink-0 select-none agy-openai-logo" style="display:block;width:14px;height:14px;color:#10a37f;">' +
    '<path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" fill="#10a37f"/>' +
    "</svg>";

  const DEEPSEEK_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="deepseek" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="#4d6bfe" class="shrink-0 select-none agy-deepseek-logo" style="display:block;width:14px;height:14px;color:#4d6bfe;">' +
    '<path d="M21.4 10.6c-.9-.2-1.8.1-2.5.7-.4.3-.8.3-1.1 0-1.2-1.1-2.9-1.9-5.1-2.2-.8-.1-1.3-.7-1.1-1.5.2-.6.7-1 1.3-1 .5 0 .9-.4.9-.9s-.4-.9-.9-.9c-1.5 0-2.8 1-3.1 2.5-.1.6-.7 1.1-1.3 1.1-3.1.2-5.7 2.2-6.6 5.2-.5 1.8-.3 3.7.7 5.2.9 1.4 2.4 2.4 4.2 2.7 1.2.2 2.5.3 3.8.3 4.3 0 8.1-2 10.2-5.5.4-.7.8-1.5 1-2.3.3-.9.7-1.5 1.3-2 .4-.3.4-1-.1-1.2-.5-.2-1-.2-1.6-.2zM9.2 14.3c-.7 0-1.2-.5-1.2-1.2s.5-1.2 1.2-1.2 1.2.5 1.2 1.2-.5 1.2-1.2 1.2zm6.8 2.4c-1.2 1.5-3.1 2.3-5.2 2.3-1.1 0-2.2-.1-3.2-.4-.4-.1-.6-.5-.5-.9.1-.4.5-.6.9-.5.9.2 1.8.3 2.8.3 1.7 0 3.2-.6 4.1-1.7.3-.3.7-.4 1-.1.3.3.4.7.1 1z" fill="#4d6bfe"/>' +
    "</svg>";

  const QWEN_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"qwen\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-qwen-logo\" style=\"display:block;width:14px;height:14px;color:#082dff;\"><path d=\"M19.713 2.825h-5.907c0-.251-.066-.503-.196-.728L12.819.728A1.46 1.46 0 0 0 11.559 0h-1.58c-.52 0-1 .275-1.26.728l-2.42 4.19a1.45 1.45 0 0 0 0 1.453l.791 1.37c.26.448.74.727 1.26.727h11.36c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-.79-1.37a1.46 1.46 0 0 0-1.26-.728zM.195 9.905l2.951 5.115a1.46 1.46 0 0 0-.531.531l-.791 1.37a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h4.84c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451L5.086 7.083a1.46 1.46 0 0 0-1.26-.728h-1.58c-.52 0-1 .276-1.26.728l-.79 1.37a1.45 1.45 0 0 0 0 1.452m15.888 13.367 2.951-5.115c.217.125.469.196.728.196h1.582c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-2.42-4.191a1.46 1.46 0 0 0-1.259-.728h-1.582c-.52 0-1 .276-1.259.728l-5.678 9.838a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h1.582c.52 0 1-.275 1.26-.728z\" fill=\"#082dff\"></path></svg>";

  const GLM_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"glm\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-glm-logo\" style=\"display:block;width:14px;height:14px;color:#3859ff;\"><defs><linearGradient id=\"agy-chatglm-g\" x1=\"-18.756%\" x2=\"70.894%\" y1=\"49.371%\" y2=\"90.944%\"><stop offset=\"0%\" stop-color=\"#504AF4\"></stop><stop offset=\"100%\" stop-color=\"#3485FF\"></stop></linearGradient></defs><path d=\"M9.917 2c4.906 0 10.178 3.947 8.93 10.58-.014.07-.037.14-.057.21l-.003-.277c-.083-3-1.534-8.934-8.87-8.934-3.393 0-8.137 3.054-7.93 8.158-.04 4.778 3.555 8.4 7.95 8.332l.073-.001c1.2-.033 2.763-.429 3.1-1.657.063-.031.26.534.268.598.048.256.112.369.192.34.981-.348 2.286-1.222 1.952-2.38-.176-.61-1.775-.147-1.921-.347.418-.979 2.234-.926 3.153-.716.443.102.657.38 1.012.442.29.052.981-.2.96.242-1.5 3.042-4.893 5.41-8.808 5.41C3.654 22 0 16.574 0 11.737 0 5.947 4.959 2 9.917 2zM9.9 5.3c.484 0 1.125.225 1.38.585 3.669.145 4.313 2.686 4.694 5.444.255 1.838.315 2.3.182 1.387l.083.59c.068.448.554.737.982.516.144-.075.254-.231.328-.47a.2.2 0 01.258-.13l.625.22a.2.2 0 01.124.238 2.172 2.172 0 01-.51.92c-.878.917-2.757.664-3.08-.62-.14-.554-.055-.626-.345-1.242-.292-.621-1.238-.709-1.69-.295-.345.315-.407.805-.406 1.282L12.6 15.9a.9.9 0 01-.9.9h-1.4a.9.9 0 01-.9-.9v-.65a1.15 1.15 0 10-2.3 0v.65a.9.9 0 01-.9.9H4.8a.9.9 0 01-.9-.9l.035-3.239c.012-1.884.356-3.658 2.47-4.134.2-.045.252.13.29.342.025.154.043.252.053.294.701 3.058 1.75 4.299 3.144 3.722l.66-.331.254-.13c.158-.082.25-.131.276-.15.012-.01-.165-.206-.407-.464l-1.012-1.067a8.925 8.925 0 01-.199-.216c-.047-.034-.116.068-.208.306-.074.157-.251.252-.272.326-.013.058.108.298.362.72.164.288.22.508-.31.343-1.04-.8-1.518-2.273-1.684-3.725-.004-.035-.162-1.913-.162-1.913a1.2 1.2 0 011.113-1.281L9.9 5.3zm12.994 8.68c.037.697-.403.704-1.213.591l-1.783-.276c-.265-.053-.385-.099-.313-.147.47-.315 3.268-.93 3.31-.168zm-.915-.083l-.926.042c-.85.077-1.452.24.338.336l.103.003c.815.012 1.264-.359.485-.381zm1.667-3.601h.01c.79.398.067 1.03-.65 1.393-.14.07-.491.176-1.052.315-.241.04-.457.092-.333.16l.01.005c1.952.958-3.123 1.534-2.495 1.285l.38-.148c.68-.266 1.614-.682 1.666-1.337.038-.48 1.253-.442 1.493-.968.048-.106 0-.236-.144-.389-.05-.047-.094-.094-.107-.148-.073-.305.7-.431 1.222-.168zm-2.568-.474c-.135 1.198-2.479 4.192-1.949 2.863l.017-.042c.298-.717.376-2.221 1.337-3.221.25-.26.636.035.595.4zm-7.976-.253c.02-.694 1.002-.968 1.346-.347.01-1.274-1.941-.768-1.346.347z\" fill=\"url(#agy-chatglm-g)\" fill-rule=\"evenodd\"></path></svg>";

  const MISTRAL_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"mistral\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-mistral-logo\" style=\"display:block;width:14px;height:14px;color:#ff8205;\"><path d=\"M3.428 3.4h3.429v3.428H3.428V3.4zm13.714 0h3.43v3.428h-3.43V3.4z\" fill=\"#FFD800\"></path><path d=\"M3.428 6.828h6.857v3.429H3.429V6.828zm10.286 0h6.857v3.429h-6.857V6.828z\" fill=\"#FFAF00\"></path><path d=\"M3.428 10.258h17.144v3.428H3.428v-3.428z\" fill=\"#FF8205\"></path><path d=\"M3.428 13.686h3.429v3.428H3.428v-3.428zm6.858 0h3.429v3.428h-3.429v-3.428zm6.856 0h3.43v3.428h-3.43v-3.428z\" fill=\"#FA500F\"></path><path d=\"M0 17.114h10.286v3.429H0v-3.429zm13.714 0H24v3.429H13.714v-3.429z\" fill=\"#E10500\"></path></svg>";

  const NEMOTRON_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"nemotron\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-nemotron-logo\" style=\"display:block;width:14px;height:14px;color:#74b71b;\"><path d=\"M10.212 8.976V7.62c.127-.01.256-.017.388-.021 3.596-.117 5.957 3.184 5.957 3.184s-2.548 3.647-5.282 3.647a3.227 3.227 0 01-1.063-.175v-4.109c1.4.174 1.681.812 2.523 2.258l1.873-1.627a4.905 4.905 0 00-3.67-1.846 6.594 6.594 0 00-.729.044m0-4.476v2.025c.13-.01.259-.019.388-.024 5.002-.174 8.261 4.226 8.261 4.226s-3.743 4.69-7.643 4.69c-.338 0-.675-.031-1.007-.092v1.25c.278.038.558.057.838.057 3.629 0 6.253-1.91 8.794-4.169.421.347 2.146 1.193 2.501 1.564-2.416 2.083-8.048 3.763-11.24 3.763-.308 0-.603-.02-.894-.048V19.5H24v-15H10.21zm0 9.756v1.068c-3.356-.616-4.287-4.21-4.287-4.21a7.173 7.173 0 014.287-2.138v1.172h-.005a3.182 3.182 0 00-2.502 1.178s.615 2.276 2.507 2.931m-5.961-3.3c1.436-1.935 3.604-3.148 5.961-3.336V6.523C5.81 6.887 2 10.723 2 10.723s2.158 6.427 8.21 7.015v-1.166C5.77 16 4.25 10.958 4.25 10.958h-.002z\" fill=\"#74B71B\" fill-rule=\"nonzero\"></path></svg>";

  const MIMO_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"mimo\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"#FF6900\" class=\"shrink-0 select-none agy-mimo-logo\" style=\"display:block;width:14px;height:14px;color:#ff6900;\"><path d=\"M12 0C8.016 0 4.756.255 2.493 2.516.23 4.776 0 8.033 0 12.012c0 3.98.23 7.235 2.494 9.497C4.757 23.77 8.017 24 12 24c3.983 0 7.243-.23 9.506-2.491C23.77 19.247 24 15.99 24 12.012c0-3.984-.233-7.243-2.502-9.504C19.234.252 15.978 0 12 0zM4.906 7.405h5.624c1.47 0 3.007.068 3.764.827.746.746.827 2.233.83 3.676v4.54a.15.15 0 0 1-.152.147h-1.947a.15.15 0 0 1-.152-.148V11.83c-.002-.806-.048-1.634-.464-2.051-.358-.36-1.026-.441-1.72-.458H7.158a.15.15 0 0 0-.151.147v6.98a.15.15 0 0 1-.152.148H4.906a.15.15 0 0 1-.15-.148V7.554a.15.15 0 0 1 .15-.149zm12.131 0h1.949a.15.15 0 0 1 .15.15v8.892a.15.15 0 0 1-.15.148h-1.949a.15.15 0 0 1-.151-.148V7.554a.15.15 0 0 1 .151-.149zM8.92 10.948h2.046c.083 0 .15.066.15.147v5.352a.15.15 0 0 1-.15.148H8.92a.15.15 0 0 1-.152-.148v-5.352a.15.15 0 0 1 .152-.147Z\"/></svg>";

  const HUNYUAN_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"hunyuan\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-hunyuan-logo\" style=\"display:block;width:14px;height:14px;color:#0055e9;\"><circle cx=\"12\" cy=\"12\" fill=\"#0055E9\" r=\"12\"></circle><path d=\"M12 0c.518 0 1.028.033 1.528.096A6.188 6.188 0 0112.12 12.28l-.12.001c-2.99 0-5.242 2.179-5.554 5.11-.223 2.086.353 4.412 2.242 6.146C3.672 22.1 0 17.479 0 12 0 5.373 5.373 0 12 0z\" fill=\"#A8DFF5\"></path><path d=\"M5.286 5a2.438 2.438 0 01.682 3.38c-3.962 5.966-3.215 10.743 2.648 15.136C3.636 22.056 0 17.452 0 12c0-1.787.39-3.482 1.09-5.006.253-.435.525-.872.817-1.311A2.438 2.438 0 015.286 5z\" fill=\"#0055E9\"></path><path d=\"M12.98.04c.272.021.543.053.81.093.583.106 1.117.254 1.538.44 6.638 2.927 8.07 10.052 1.748 15.642a4.125 4.125 0 01-5.822-.358c-1.51-1.706-1.3-4.184.357-5.822.858-.848 3.108-1.223 4.045-2.441 1.257-1.634 2.122-6.009-2.523-7.506L12.98.039z\" fill=\"#00BCFF\"></path><path d=\"M13.528.096A6.187 6.187 0 0112 12.281a5.75 5.75 0 00-1.71.255c.147-.905.595-1.784 1.321-2.501.858-.848 3.108-1.223 4.045-2.441 1.27-1.651 2.14-6.104-2.676-7.554.184.014.367.033.548.056z\" fill=\"#ECECEE\"></path></svg>";

  const KIMI_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"kimi\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-kimi-logo\" style=\"display:block;width:14px;height:14px;color:#1783ff;\"><path d=\"M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z\" fill=\"#1783FF\"></path><path d=\"M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z\" fill=\"#94a3b8\"></path></svg>";

  const LLAMA_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"llama\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"#0082FB\" fill-rule=\"evenodd\" class=\"shrink-0 select-none agy-llama-logo\" style=\"display:block;width:14px;height:14px;color:#0082fb;\"><path d=\"M6.897 4c1.915 0 3.516.932 5.43 3.376l.282-.373c.19-.246.383-.484.58-.71l.313-.35C14.588 4.788 15.792 4 17.225 4c1.273 0 2.469.557 3.491 1.516l.218.213c1.73 1.765 2.917 4.71 3.053 8.026l.011.392.002.25c0 1.501-.28 2.759-.818 3.7l-.14.23-.108.153c-.301.42-.664.758-1.086 1.009l-.265.142-.087.04a3.493 3.493 0 01-.302.118 4.117 4.117 0 01-1.33.208c-.524 0-.996-.067-1.438-.215-.614-.204-1.163-.56-1.726-1.116l-.227-.235c-.753-.812-1.534-1.976-2.493-3.586l-1.43-2.41-.544-.895-1.766 3.13-.343.592C7.597 19.156 6.227 20 4.356 20c-1.21 0-2.205-.42-2.936-1.182l-.168-.184c-.484-.573-.837-1.311-1.043-2.189l-.067-.32a8.69 8.69 0 01-.136-1.288L0 14.468c.002-.745.06-1.49.174-2.23l.1-.573c.298-1.53.828-2.958 1.536-4.157l.209-.34c1.177-1.83 2.789-3.053 4.615-3.16L6.897 4zm-.033 2.615l-.201.01c-.83.083-1.606.673-2.252 1.577l-.138.199-.01.018c-.67 1.017-1.185 2.378-1.456 3.845l-.004.022a12.591 12.591 0 00-.207 2.254l.002.188c.004.18.017.36.04.54l.043.291c.092.503.257.908.486 1.208l.117.137c.303.323.698.492 1.17.492 1.1 0 1.796-.676 3.696-3.641l2.175-3.4.454-.701-.139-.198C9.11 7.3 8.084 6.616 6.864 6.616zm10.196-.552l-.176.007c-.635.048-1.223.359-1.82.933l-.196.198c-.439.462-.887 1.064-1.367 1.807l.266.398c.18.274.362.56.55.858l.293.475 1.396 2.335.695 1.114c.583.926 1.03 1.6 1.408 2.082l.213.262c.282.326.529.54.777.673l.102.05c.227.1.457.138.718.138.176.002.35-.023.518-.073.338-.104.61-.32.813-.637l.095-.163.077-.162c.194-.459.29-1.06.29-1.785l-.006-.449c-.08-2.871-.938-5.372-2.2-6.798l-.176-.189c-.67-.683-1.444-1.074-2.27-1.074z\"></path></svg>";

  const GROK_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"grok\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"#a1a1aa\" fill-rule=\"evenodd\" class=\"shrink-0 select-none agy-grok-logo\" style=\"display:block;width:14px;height:14px;color:#a1a1aa;\"><path d=\"M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815\"></path></svg>";

  const STEP_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"step\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-step-logo\" style=\"display:block;width:14px;height:14px;color:#0160ff;\"><path d=\"M22.012 0h1.032v.927H24v.968h-.956V3.78h-1.032V1.896h-1.878v-.97h1.878V0zM2.6 12.371V1.87h.969v10.502h-.97zm10.423.66h10.95v.918h-6.208v9.579h-4.742V13.03zM5.629 3.333v12.356H0v4.51h10.386V8L20.859 8l-.003-4.668-15.227.001z\" fill=\"url(#agy-stepfun-g)\" fill-rule=\"evenodd\"></path><defs><linearGradient gradientUnits=\"userSpaceOnUse\" id=\"agy-stepfun-g\" x1=\"1.646\" x2=\"18.342\" y1=\"1.916\" y2=\"22.091\"><stop stop-color=\"#01A9FF\"></stop><stop offset=\"1\" stop-color=\"#0160FF\"></stop></linearGradient></defs></svg>";

  const YI_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"yi\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"#94a3b8\" fill-rule=\"evenodd\" class=\"shrink-0 select-none agy-yi-logo\" style=\"display:block;width:14px;height:14px;color:#00ff25;\"><path d=\"M18.62 13.927c.611 0 1.107.505 1.107 1.128v5.817c0 .623-.496 1.128-1.108 1.128a1.118 1.118 0 01-1.108-1.128v-5.817c0-.623.496-1.128 1.108-1.128zM16.59 3.052a1.094 1.094 0 011.562-.129c.466.404.522 1.116.126 1.59l-5.938 7.111v9.147c0 .624-.496 1.129-1.108 1.129a1.118 1.118 0 01-1.108-1.129v-9.477l.003-.088.01-.087c.015-.232.102-.462.261-.654l6.192-7.413zM2.906 2.256a1.094 1.094 0 011.559.157l4.387 5.45a1.142 1.142 0 01-.155 1.587 1.094 1.094 0 01-1.559-.157l-4.387-5.45a1.144 1.144 0 01.06-1.498l.095-.09z\"></path><ellipse cx=\"20.146\" cy=\"10.692\" fill=\"#00FF25\" rx=\"1.354\" ry=\"1.379\"></ellipse></svg>";

  const COHERE_LOGO_SVG =
    "<svg xmlns=\"http://www.w3.org/2000/svg\" data-icon=\"\" data-agy-model-logo=\"cohere\" aria-hidden=\"true\" width=\"14\" height=\"14\" viewBox=\"0 0 24 24\" fill=\"none\" class=\"shrink-0 select-none agy-cohere-logo\" style=\"display:block;width:14px;height:14px;color:#ff7759;\"><path clip-rule=\"evenodd\" d=\"M8.128 14.099c.592 0 1.77-.033 3.398-.703 1.897-.781 5.672-2.2 8.395-3.656 1.905-1.018 2.74-2.366 2.74-4.18A4.56 4.56 0 0018.1 1H7.549A6.55 6.55 0 001 7.55c0 3.617 2.745 6.549 7.128 6.549z\" fill=\"#39594D\" fill-rule=\"evenodd\"></path><path clip-rule=\"evenodd\" d=\"M9.912 18.61a4.387 4.387 0 012.705-4.052l3.323-1.38c3.361-1.394 7.06 1.076 7.06 4.715a5.104 5.104 0 01-5.105 5.104l-3.597-.001a4.386 4.386 0 01-4.386-4.387z\" fill=\"#D18EE2\" fill-rule=\"evenodd\"></path><path d=\"M4.776 14.962A3.775 3.775 0 001 18.738v.489a3.776 3.776 0 007.551 0v-.49a3.775 3.775 0 00-3.775-3.775z\" fill=\"#FF7759\"></path></svg>";

  const GEMINI_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="gemini" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" class="shrink-0 select-none agy-gemini-logo" style="display:block;width:14px;height:14px;">' +
    '<defs>' +
    '<linearGradient id="agy-gem-base" x1="0%" y1="0%" x2="100%" y2="100%">' +
    '<stop offset="0%" stop-color="#EA4335"/>' +
    '<stop offset="35%" stop-color="#FBBC04"/>' +
    '<stop offset="68%" stop-color="#34A853"/>' +
    '<stop offset="100%" stop-color="#4285F4"/>' +
    '</linearGradient>' +
    '<radialGradient id="agy-gem-r" cx="50%" cy="6%" r="46%"><stop offset="0%" stop-color="#EA4335"/><stop offset="45%" stop-color="#EA4335" stop-opacity="0.85"/><stop offset="100%" stop-color="#EA4335" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="agy-gem-y" cx="6%" cy="50%" r="46%"><stop offset="0%" stop-color="#FBBC04"/><stop offset="45%" stop-color="#FBBC04" stop-opacity="0.85"/><stop offset="100%" stop-color="#FBBC04" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="agy-gem-g" cx="50%" cy="94%" r="46%"><stop offset="0%" stop-color="#34A853"/><stop offset="45%" stop-color="#34A853" stop-opacity="0.85"/><stop offset="100%" stop-color="#34A853" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="agy-gem-b" cx="94%" cy="50%" r="46%"><stop offset="0%" stop-color="#4285F4"/><stop offset="45%" stop-color="#4285F4" stop-opacity="0.85"/><stop offset="100%" stop-color="#4285F4" stop-opacity="0"/></radialGradient>' +
    '</defs>' +
    '<path d="M12 1C12.7 7.1 16.9 11.3 23 12C16.9 12.7 12.7 16.9 12 23C11.3 16.9 7.1 12.7 1 12C7.1 11.3 11.3 7.1 12 1Z" fill="url(#agy-gem-base)"/>' +
    '<path d="M12 1C12.7 7.1 16.9 11.3 23 12C16.9 12.7 12.7 16.9 12 23C11.3 16.9 7.1 12.7 1 12C7.1 11.3 11.3 7.1 12 1Z" fill="url(#agy-gem-r)"/>' +
    '<path d="M12 1C12.7 7.1 16.9 11.3 23 12C16.9 12.7 12.7 16.9 12 23C11.3 16.9 7.1 12.7 1 12C7.1 11.3 11.3 7.1 12 1Z" fill="url(#agy-gem-y)"/>' +
    '<path d="M12 1C12.7 7.1 16.9 11.3 23 12C16.9 12.7 12.7 16.9 12 23C11.3 16.9 7.1 12.7 1 12C7.1 11.3 11.3 7.1 12 1Z" fill="url(#agy-gem-g)"/>' +
    '<path d="M12 1C12.7 7.1 16.9 11.3 23 12C16.9 12.7 12.7 16.9 12 23C11.3 16.9 7.1 12.7 1 12C7.1 11.3 11.3 7.1 12 1Z" fill="url(#agy-gem-b)"/>' +
    "</svg>";

  const MINIMAX_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(MINIMAX_LOGO_SVG);
  const CLAUDE_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(CLAUDE_LOGO_SVG);
  const AISTUDIO_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(AISTUDIO_LOGO_SVG);
  const GEMINI_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(GEMINI_LOGO_SVG);
  const OPENCODE_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(OPENCODE_LOGO_SVG);
  const FREEBUFF_LOGO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" data-icon="" data-agy-model-logo="freebuff" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 select-none" style="display:block;width:14px;height:14px;"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/></svg>';
  const FREEBUFF_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(FREEBUFF_LOGO_SVG);
  const OPENAI_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(OPENAI_LOGO_SVG);
  const DEEPSEEK_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(DEEPSEEK_LOGO_SVG);
  const QWEN_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(QWEN_LOGO_SVG);
  const GLM_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(GLM_LOGO_SVG);
  const MISTRAL_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(MISTRAL_LOGO_SVG);
  const NEMOTRON_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(NEMOTRON_LOGO_SVG);
  const MIMO_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(MIMO_LOGO_SVG);
  const HUNYUAN_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(HUNYUAN_LOGO_SVG);
  const KIMI_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(KIMI_LOGO_SVG);
  const LLAMA_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(LLAMA_LOGO_SVG);
  const GROK_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(GROK_LOGO_SVG);
  const STEP_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(STEP_LOGO_SVG);
  const YI_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(YI_LOGO_SVG);
  const COHERE_LOGO_DATA_URI = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(COHERE_LOGO_SVG);

  function resolveModelFamily(providerId, modelId) {
    const pid = String(providerId || "").trim().toLowerCase();
    const mid = String(modelId || "").trim().toLowerCase();
    if (pid === "kali" || /^kali(?:\b|[-_@])/i.test(mid) || /^persona:kali/i.test(mid)) return "kali";
    if (/deepseek/i.test(mid)) return "deepseek";
    if (/qwen/i.test(mid)) return "qwen";
    if (/(?:^|[\s\-_/:])glm(?:[\s\-_0-9.]|$)|chatglm|zhipu/i.test(mid)) return "glm";
    if (/mistral|codestral|mixtral|pixtral/i.test(mid)) return "mistral";
    if (/nemotron|nvidia/i.test(mid)) return "nemotron";
    if (/(?:^|[\s\-_/:])mi[-_]?mo(?:[\s\-_0-9.]|$)|xiaomi/i.test(mid)) return "mimo";
    if (/hunyuan|(?:^|[\s\-_/:])hy[\s\-_]?[0-9]+(?:\.[0-9]+)?(?:[\s\-_/:]|$)/i.test(mid)) return "hunyuan";
    if (/(?:^|[\s\-_/:])kimi(?:[\s\-_0-9.]|$)|moonshot/i.test(mid)) return "kimi";
    if (/(?:^|[\s\-_/:])llama(?:[\s\-_0-9.]|$)|(?:^|[\s\-_/:])meta[-_/]llama/i.test(mid)) return "llama";
    if (/(?:^|[\s\-_/:])grok(?:[\s\-_0-9.]|$)|(?:^|[\s\-_/:])x[-_]?ai(?:[\s\-_/:]|$)/i.test(mid)) return "grok";
    if (/(?:^|[\s\-_/:])step[-_]?[0-9]+|stepfun/i.test(mid)) return "step";
    if (/(?:^|[\s\-_/:])yi[-_](?:[0-9]|lightning|large|medium|vision|coder|spark)|01\.ai/i.test(mid)) return "yi";
    if (/cohere|(?:^|[\s\-_/:])command[-_](?:r|a)(?:[\s\-_0-9.]|$)/i.test(mid)) return "cohere";
    if (/claude|sonnet|opus|haiku|anthropic/i.test(mid)) return "claude";
    if (/gemini|(?:^|[\s\-_/:])(?:neon|helium|carbon|hydrogen)(?:[\s\-_0-9.]|$)|aistudio/i.test(mid)) return "gemini";
    if (/chatgpt|openai|(?:^|[-_/:])gpt[-_0-9]|(?:^|[-_/:])o[134](?:[-_]|$)|codex/i.test(mid)) return "chatgpt";
    if (/minimax/i.test(mid)) return "minimax";
    if (pid === "claude") return "claude";
    if (pid === "aistudio" || pid === "geminiweb" || pid === "gemini") return "gemini";
    if (pid === "chatgpt" || pid === "openai") return "chatgpt";
    if (pid === "opencode") return "opencode";
    if (pid === "freebuff") return "freebuff";
    if (pid === "minimax") return "minimax";
    return "";
  }

  function getFamilyLogoAssets(family) {
    switch (String(family || "").toLowerCase()) {
      case "kali":
        return { logoSvg: KALI_LOGO_SVG, logoDataUri: KALI_LOGO_DATA_URI };
      case "deepseek":
        return { logoSvg: DEEPSEEK_LOGO_SVG, logoDataUri: DEEPSEEK_LOGO_DATA_URI };
      case "minimax":
        return { logoSvg: MINIMAX_LOGO_SVG, logoDataUri: MINIMAX_LOGO_DATA_URI };
      case "claude":
        return { logoSvg: CLAUDE_LOGO_SVG, logoDataUri: CLAUDE_LOGO_DATA_URI };
      case "gemini":
      case "aistudio":
      case "geminiweb":
        return { logoSvg: GEMINI_LOGO_SVG, logoDataUri: GEMINI_LOGO_DATA_URI };
      case "chatgpt":
      case "openai":
        return { logoSvg: OPENAI_LOGO_SVG, logoDataUri: OPENAI_LOGO_DATA_URI };
      case "opencode":
        return { logoSvg: OPENCODE_LOGO_SVG, logoDataUri: OPENCODE_LOGO_DATA_URI };
      case "freebuff":
        return { logoSvg: FREEBUFF_LOGO_SVG, logoDataUri: FREEBUFF_LOGO_DATA_URI };
      case "qwen":
        return { logoSvg: QWEN_LOGO_SVG, logoDataUri: QWEN_LOGO_DATA_URI };
      case "glm":
        return { logoSvg: GLM_LOGO_SVG, logoDataUri: GLM_LOGO_DATA_URI };
      case "mistral":
        return { logoSvg: MISTRAL_LOGO_SVG, logoDataUri: MISTRAL_LOGO_DATA_URI };
      case "nemotron":
        return { logoSvg: NEMOTRON_LOGO_SVG, logoDataUri: NEMOTRON_LOGO_DATA_URI };
      case "mimo":
        return { logoSvg: MIMO_LOGO_SVG, logoDataUri: MIMO_LOGO_DATA_URI };
      case "hunyuan":
        return { logoSvg: HUNYUAN_LOGO_SVG, logoDataUri: HUNYUAN_LOGO_DATA_URI };
      case "kimi":
        return { logoSvg: KIMI_LOGO_SVG, logoDataUri: KIMI_LOGO_DATA_URI };
      case "llama":
        return { logoSvg: LLAMA_LOGO_SVG, logoDataUri: LLAMA_LOGO_DATA_URI };
      case "grok":
        return { logoSvg: GROK_LOGO_SVG, logoDataUri: GROK_LOGO_DATA_URI };
      case "step":
        return { logoSvg: STEP_LOGO_SVG, logoDataUri: STEP_LOGO_DATA_URI };
      case "yi":
        return { logoSvg: YI_LOGO_SVG, logoDataUri: YI_LOGO_DATA_URI };
      case "cohere":
        return { logoSvg: COHERE_LOGO_SVG, logoDataUri: COHERE_LOGO_DATA_URI };
      default:
        return null;
    }
  }

  function pickModelLogoSvg(providerId, modelId, fallbackSvg) {
    const family = resolveModelFamily(providerId, modelId);
    const assets = getFamilyLogoAssets(family);
    if (assets?.logoSvg) return assets.logoSvg;
    return fallbackSvg;
  }

  let logoSvgSeq = 0;
  function uniqueLogoSvg(svg) {
    logoSvgSeq += 1;
    const suffix = String(logoSvgSeq);
    return String(svg || "")
      .replace(/agy-mm-g/g, `agy-mm-g-${suffix}`)
      .replace(/agy-kali-g/g, `agy-kali-g-${suffix}`)
      .replace(/agy-ais-g/g, `agy-ais-g-${suffix}`)
      .replace(/agy-gem-(base|[crygb])/g, `agy-gem-$1-${suffix}`)
      .replace(/agy-chatglm-g/g, `agy-chatglm-g-${suffix}`)
      .replace(/agy-stepfun-g/g, `agy-stepfun-g-${suffix}`);
  }

  const CHECK_ICON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 select-none"><polyline points="20 6 9 17 4 12"/></svg>';

  const RIGHT_CHEVRON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" width="14" height="14" fill="currentColor" aria-hidden="true" class="shrink-0 opacity-50"><path d="M504-480 320-664l56-56 240 240-240 240-56-56 184-184Z"/></svg>';

  const NEW_BADGE_INFO_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" width="12" height="12" fill="currentColor" aria-hidden="true" class="h-3 w-3 flex-none"><path d="M440-280h80v-240h-80v240Zm40-320q17 0 28.5-11.5T520-640q0-17-11.5-28.5T480-680q-17 0-28.5 11.5T440-640q0 17 11.5 28.5T480-600Zm0 520q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z"/></svg>';

  const INFO_ICON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 select-none"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';

  let activeEffortFlyout = null;
  let activeKaliFlyout = null;

  const MODEL_FLYOUT_SELECTOR =
    '[data-agy-provider-flyout], [data-agy-kali-flyout], [data-agy-kali-base-flyout], [data-agy-effort-flyout]';
  const MODEL_PICKER_ANCHOR_SELECTOR =
    '[data-testid="model-selector-scroll-container"], [data-testid="orchestrator-picker-default"], [data-testid="orchestrator-picker-row"]';
  const FLYOUT_GUARD_EVENTS = ["pointerout", "pointerleave", "mouseout", "mouseleave"];

  function hasOpenModelSelector() {
    if (typeof document === "undefined" || typeof document.querySelector !== "function") return true;
    return Boolean(document.querySelector(MODEL_PICKER_ANCHOR_SELECTOR));
  }

  function isTargetInsideAgyFlyout(node) {
    if (!node || typeof node.closest !== "function") return false;
    return Boolean(node.closest(MODEL_FLYOUT_SELECTOR));
  }

  function isElHovered(el) {
    if (!el || !el.isConnected || typeof el.matches !== "function") return false;
    try {
      return el.matches(":hover");
    } catch {
      return false;
    }
  }

  function attachFlyoutLeaveGuards(popEl) {
    const handler = (ev) => {
      if (!activeKaliFlyout && !activeEffortFlyout) return;
      if (isTargetInsideAgyFlyout(ev?.relatedTarget)) {
        if (typeof ev.stopImmediatePropagation === "function") {
          ev.stopImmediatePropagation();
        } else if (typeof ev.stopPropagation === "function") {
          ev.stopPropagation();
        }
      }
    };
    const targets = [];
    if (popEl && typeof popEl.addEventListener === "function") {
      for (const evtName of FLYOUT_GUARD_EVENTS) {
        popEl.addEventListener(evtName, handler, true);
      }
      targets.push(popEl);
    }
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      for (const evtName of FLYOUT_GUARD_EVENTS) {
        document.addEventListener(evtName, handler, true);
      }
      targets.push(document);
    }
    return () => {
      for (const target of targets) {
        if (typeof target.removeEventListener !== "function") continue;
        for (const evtName of FLYOUT_GUARD_EVENTS) {
          target.removeEventListener(evtName, handler, true);
        }
      }
    };
  }

  function clearKaliFlyoutCloseTimer() {
    if (activeKaliFlyout?.timer) {
      clearTimeout(activeKaliFlyout.timer);
      activeKaliFlyout.timer = null;
    }
  }

  function closeActiveKaliFlyout() {
    if (!activeKaliFlyout) return;
    clearKaliFlyoutCloseTimer();
    const { el, row, onDocKey, removeLeaveGuards } = activeKaliFlyout;
    activeKaliFlyout = null;
    if (typeof removeLeaveGuards === "function") {
      removeLeaveGuards();
    }
    if (row && typeof row.setAttribute === "function") {
      row.setAttribute("aria-expanded", "false");
    }
    if (onDocKey && typeof document.removeEventListener === "function") {
      document.removeEventListener("keydown", onDocKey, true);
    }
    if (el && typeof el.remove === "function") {
      el.remove();
    }
  }

  function closeAllModelFlyouts() {
    closeActiveEffortFlyout();
    closeActiveKaliFlyout();
    if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
      for (const orphan of document.querySelectorAll(MODEL_FLYOUT_SELECTOR)) {
        if (orphan && typeof orphan.remove === "function") {
          orphan.remove();
        }
      }
      for (const row of document.querySelectorAll(
        '[data-agy-provider-family][aria-expanded="true"], [data-agy-persona-option="1"][aria-expanded="true"]'
      )) {
        if (row && typeof row.setAttribute === "function") {
          row.setAttribute("aria-expanded", "false");
        }
      }
    }
  }

  function scheduleCloseKaliFlyout(delayMs = 360) {
    if (!activeKaliFlyout) return;
    clearKaliFlyoutCloseTimer();
    activeKaliFlyout.timer = setTimeout(() => {
      if (!activeKaliFlyout) return;
      if (
        !activeKaliFlyout.popEl?.isConnected ||
        !activeKaliFlyout.row?.isConnected ||
        !hasOpenModelSelector()
      ) {
        closeAllModelFlyouts();
        return;
      }
      if (activeEffortFlyout && activeEffortFlyout.popEl === activeKaliFlyout.el) {
        return;
      }
      if (
        isElHovered(activeKaliFlyout.el) ||
        isElHovered(activeKaliFlyout.row) ||
        isElHovered(activeEffortFlyout?.el)
      ) {
        return;
      }
      closeActiveKaliFlyout();
    }, delayMs);
  }

  function clearEffortFlyoutCloseTimer() {
    if (activeEffortFlyout?.timer) {
      clearTimeout(activeEffortFlyout.timer);
      activeEffortFlyout.timer = null;
    }
  }

  function closeActiveEffortFlyout() {
    if (!activeEffortFlyout) return;
    clearEffortFlyoutCloseTimer();
    const { el, row, onDocKey, removeLeaveGuards } = activeEffortFlyout;
    activeEffortFlyout = null;
    if (typeof removeLeaveGuards === "function") {
      removeLeaveGuards();
    }
    if (row && typeof row.setAttribute === "function") {
      row.setAttribute("aria-expanded", "false");
    }
    if (onDocKey && typeof document.removeEventListener === "function") {
      document.removeEventListener("keydown", onDocKey, true);
    }
    if (el && typeof el.remove === "function") {
      el.remove();
    }
  }

  function scheduleCloseEffortFlyout(delayMs = 300) {
    if (!activeEffortFlyout) return;
    clearEffortFlyoutCloseTimer();
    activeEffortFlyout.timer = setTimeout(() => {
      if (!activeEffortFlyout) return;
      if (
        !activeEffortFlyout.popEl?.isConnected ||
        !activeEffortFlyout.row?.isConnected ||
        !hasOpenModelSelector()
      ) {
        closeActiveEffortFlyout();
        return;
      }
      if (
        isElHovered(activeEffortFlyout.el) ||
        isElHovered(activeEffortFlyout.row)
      ) {
        return;
      }
      closeActiveEffortFlyout();
    }, delayMs);
  }

  function positionEffortFlyout(flyEl, rowEl, popEl) {
    const rowRect = rowEl?.getBoundingClientRect?.() || { left: 0, right: 200, top: 80, bottom: 112 };
    const popRect = popEl?.getBoundingClientRect?.() || rowRect;
    const isSubmodelFlyout = Boolean(
      flyEl?.hasAttribute?.("data-agy-provider-flyout") ||
        flyEl?.hasAttribute?.("data-agy-kali-flyout") ||
        flyEl?.hasAttribute?.("data-agy-kali-base-flyout")
    );
    const flyRect = flyEl?.getBoundingClientRect?.() || { width: 0, height: 0 };
    const vw = typeof window !== "undefined" ? window.innerWidth || 1280 : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight || 800 : 800;
    // Prefer offsetWidth/offsetHeight so data-starting-style scaleX(0.95) never underestimates flyout width.
    const measuredW = Math.max(Number(flyEl?.offsetWidth) || 0, Number(flyRect.width) || 0);
    const measuredH = Math.max(Number(flyEl?.offsetHeight) || 0, Number(flyRect.height) || 0);
    const flyW = Math.min(vw - 24, measuredW || (isSubmodelFlyout ? 260 : 172));
    const flyH = Math.min(vh - 24, measuredH || 180);

    let left = popRect.right - 2;
    let side = "right";
    if (left + flyW > vw - 12) {
      // Keep 4px left-side flip offset expected by tests/swarmCatalog.test.mjs:397;
      // .agy-effort-flyout[data-side="left"]::before (width:16px, right:-12px) bridges it.
      const leftCandidate = popRect.left - flyW - 4;
      if (leftCandidate >= 12) {
        left = leftCandidate;
        side = "left";
      } else {
        left = Math.max(12, vw - flyW - 12);
      }
    }
    const top = Math.max(12, Math.min(rowRect.top - 5, vh - flyH - 12));
    flyEl.dataset.side = side;
    flyEl.style.left = `${Math.round(left)}px`;
    flyEl.style.top = `${Math.round(top)}px`;
  }

  function clickOrchestratorSelectFallback(popEl) {
    const candidates = [
      popEl?.isConnected ? popEl.querySelector?.('[data-testid="orchestrator-picker-default"]') : null,
      popEl?.isConnected ? popEl.querySelector?.('[data-testid="orchestrator-picker-row"]') : null,
      document.querySelector?.('[data-testid="model-selector-orchestrator"]'),
    ];
    for (const el of candidates) {
      if (el && typeof el.click === "function") {
        try {
          el.click();
          return true;
        } catch {}
      }
    }
    return false;
  }

  function setTriggerOrchPinned(pinned) {
    const btn =
      document.querySelector?.('button[data-testid="model-selector-trigger"]') ||
      document
        .querySelector?.('.surface-composer-card, [data-agy-role="composer"]')
        ?.querySelector?.('button[aria-haspopup="listbox"], button[aria-haspopup="menu"]');
    if (!btn?.dataset) return;
    if (pinned) {
      btn.dataset.agyOrchPinned = "1";
    } else {
      delete btn.dataset.agyOrchPinned;
    }
  }

  function clickNonOrchestratorSelectFallback(popEl) {
    const composerBtn =
      document
        .querySelector?.('.surface-composer-card, [data-agy-role="composer"]')
        ?.querySelector?.('button[aria-haspopup="listbox"], button[aria-haspopup="menu"]');
    const triggerBtn =
      document.querySelector?.('button[data-testid="model-selector-trigger"]') || composerBtn;
    const isCurrentlyOrch = Boolean(
      /^\s*orchestrator\b/i.test(String(triggerBtn?.getAttribute?.("data-model-label") || "")) ||
        /^\s*orchestrator\b/i.test(String(triggerBtn?.textContent || "")) ||
        triggerBtn?.querySelector?.('[data-testid="model-selector-orchestrator-model"]') ||
        document.querySelector?.('[data-testid="model-selector-orchestrator"] [data-testid="menu-item-check"]')
    );
    if (!isCurrentlyOrch) return false;
    const roots = [];
    const scrollContainer = document.querySelector?.('[data-testid="model-selector-scroll-container"]');
    if (scrollContainer) roots.push(scrollContainer);
    if (popEl?.isConnected && !roots.includes(popEl)) roots.push(popEl);
    for (const open of document.querySelectorAll?.('[role="menu"], [role="listbox"]') || []) {
      if (!roots.includes(open)) roots.push(open);
    }
    const itemSel =
      '[data-testid="model-selector-item"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
    let fallbackBtn = null;
    for (const root of roots) {
      const items = root.querySelectorAll?.(itemSel) || [];
      for (const el of items) {
        if (!el || typeof el.click !== "function") continue;
        if (el.getAttribute?.("data-agy-persona-option") === "1") continue;
        if (
          el.closest?.(
            '[data-agy-persona-list="1"], [data-agy-effort-flyout="1"], [data-agy-kali-flyout="1"], [data-agy-kali-base-flyout="1"]'
          )
        ) {
          continue;
        }
        const tid = String(el.getAttribute?.("data-testid") || "").toLowerCase();
        if (tid.includes("orchestrator") || tid.includes("view-usage") || tid.includes("refresh")) continue;
        const txt = String(el.textContent || "").trim();
        if (!txt || /^(orchestrator|view usage|model)\b/i.test(txt)) continue;
        if (tid === "model-selector-item" || /gemini|claude/i.test(txt)) {
          try {
            el.click();
            return true;
          } catch {}
        }
        if (!fallbackBtn) fallbackBtn = el;
      }
    }
    if (fallbackBtn) {
      try {
        fallbackBtn.click();
        return true;
      } catch {}
    }
    return false;
  }

  let suppressNativePersonaClearUntil = 0;

  const THINKING_LEVEL_LABELS = {
    off: "Off",
    light: "Light",
    low: "Low",
    standard: "Standard",
    medium: "Medium",
    extended: "Extended",
    high: "High",
    xhigh: "XHigh",
    heavy: "Heavy",
    max: "Max",
  };
  const THINKING_LEVEL_ORDER = ["off", "light", "low", "standard", "medium", "extended", "high", "xhigh", "heavy", "max"];

  function isMinimaxAdaptiveOnlyModel(modelId) {
    return /^(?:minimax-(?:m4(?:-highspeed)?|m3\.1-flash)|deepseek-flash)$/i.test(String(modelId || "").replace(/^minimax:/i, ""));
  }

  function getProviderModelThinkingLevels(providerId, modelId) {
    const pid = String(providerId || "").toLowerCase();
    const mId = String(modelId || "").trim().toLowerCase();
    const catalog = getProviderCatalog(pid);
    const found = catalog.find((m) => String(m?.id || "").toLowerCase() === mId);
    // Catalog entries may carry efforts as strings or as { id } objects.
    const normalizeEfforts = (list) =>
      (Array.isArray(list) ? list : [])
        .map((l) => String(typeof l === "string" ? l : l?.id || "").trim().toLowerCase())
        .filter((l) => Boolean(THINKING_LEVEL_LABELS[l]));
    if (!found) return [];
    if (found.configurableThinkingEffort === false) return [];
    const fromEfforts = normalizeEfforts(found.efforts);
    if (fromEfforts.length > 0) return fromEfforts;
    const fromThinking = normalizeEfforts(found.thinkingEfforts);
    if (fromThinking.length > 0) return fromThinking;
    if (pid === "chatgpt" && found.configurableThinkingEffort === true) return ["standard", "extended"];
    return [];
  }

  function getAvailableThinkingLevels(state, activeId) {
    const levels = (() => {
      const normalizedId = String(activeId || "").trim().replace(/^persona:/i, "");
      if (!normalizedId) return [];
      if (normalizedId.startsWith("raw@minimax:")) {
        const mId = normalizedId.slice("raw@minimax:".length);
        return isMinimaxAdaptiveOnlyModel(mId)
          ? ["low", "medium", "high", "max"]
          : ["off", "low", "medium", "high", "max"];
      }
      const provMatch = normalizedId.match(/^raw@(chatgpt|claude|aistudio|geminiweb|opencode|freebuff):(.+)$/i);
      if (provMatch) {
        return getProviderModelThinkingLevels(provMatch[1], provMatch[2]);
      }
      const matchPersona = (state?.personas || []).find((p) => normalizedId.startsWith(`${p.id}@`));
      const anyPersonaMatch = matchPersona || (!normalizedId.startsWith("raw@") && normalizedId.includes("@"));
      if (anyPersonaMatch) {
        const baseVal = normalizedId.endsWith("@native") ? "native" : normalizedId.replace(/^[^@]+@/, "");
        const baseProvMatch = baseVal.match(/^(chatgpt|claude|aistudio|geminiweb|opencode|freebuff):(.+)$/i);
        if (baseProvMatch) {
          return getProviderModelThinkingLevels(baseProvMatch[1], baseProvMatch[2]);
        }
        const mId = baseVal.replace(/^minimax:/i, "");
        const adaptiveOnly = baseVal.startsWith("minimax:") && isMinimaxAdaptiveOnlyModel(mId);
        const rawLevels = Array.isArray(matchPersona?.levels) && matchPersona.levels.length > 0
          ? matchPersona.levels.map((l) => String(l || "").toLowerCase()).filter((l) => THINKING_LEVEL_LABELS[l])
          : ["low", "medium", "high", "max"];
        const set = new Set(rawLevels);
        if (matchPersona?.thinking_off === true && !adaptiveOnly) {
          set.add("off");
        }
        if (adaptiveOnly) {
          set.delete("off");
        }
        return THINKING_LEVEL_ORDER.filter((l) => set.has(l));
      }
      return ["off", "low", "medium", "high", "max"];
    })();
    if (levels.length > 0) return levels;
    // A catalog entry without thinkingEfforts must not hide an effort the user already picked.
    const normalizedId = String(activeId || "").trim().replace(/^persona:/i, "");
    const m = normalizedId.match(/(?:^|[@])((?:chatgpt|claude|aistudio|geminiweb|opencode|freebuff)):(.+)$/i);
    if (!m) return levels;
    const found = getProviderCatalog(m[1].toLowerCase()).find(
      (x) => String(x?.id || "").toLowerCase() === m[2].trim().toLowerCase()
    );
    if (found && found.configurableThinkingEffort === false) return levels;
    const persisted = String(state?.thinkingLevel || "").trim().toLowerCase();
    if (persisted && THINKING_LEVEL_LABELS[persisted]) return [persisted];
    const matchPersona = (state?.personas || []).find((p) => normalizedId.startsWith(`${p.id}@`));
    const dflt = String(matchPersona?.defaultThinkingLevel || "").trim().toLowerCase();
    if (dflt && THINKING_LEVEL_LABELS[dflt]) return [dflt];
    return levels;
  }

  function getActiveThinkingLevel(state, activeId) {
    const allowed = getAvailableThinkingLevels(state, activeId);
    if (allowed.length === 0) return "";
    const raw = String(state?.thinkingLevel || "").trim().toLowerCase();
    if (raw && allowed.includes(raw)) return raw;
    const normalizedId = String(activeId || "").trim().replace(/^persona:/i, "");
    const matchPersona = Array.isArray(state?.personas)
      ? state.personas.find((p) => normalizedId.startsWith(`${p.id}@`))
      : null;
    const preferredDefault = String(matchPersona?.defaultThinkingLevel || "").trim().toLowerCase();
    if (preferredDefault && allowed.includes(preferredDefault)) return preferredDefault;
    if (allowed.includes("standard")) return "standard";
    if (allowed.includes("medium")) return "medium";
    if (allowed.includes("high")) return "high";
    return allowed[0];
  }

  function resolvePersonaDisplayInfo(state, activeId) {
    const normalizedId = String(activeId || "").trim().replace(/^persona:/i, "");
    if (!normalizedId) return null;
    const activeLevel = getActiveThinkingLevel(state, normalizedId);
    const levelLabel = activeLevel && THINKING_LEVEL_LABELS[activeLevel] ? THINKING_LEVEL_LABELS[activeLevel] : "";
    const providerAssets = {
      minimax: { logoSvg: MINIMAX_LOGO_SVG, logoDataUri: MINIMAX_LOGO_DATA_URI },
      claude: { logoSvg: CLAUDE_LOGO_SVG, logoDataUri: CLAUDE_LOGO_DATA_URI },
      aistudio: { logoSvg: AISTUDIO_LOGO_SVG, logoDataUri: AISTUDIO_LOGO_DATA_URI },
      geminiweb: { logoSvg: GEMINI_LOGO_SVG, logoDataUri: GEMINI_LOGO_DATA_URI },
      gemini: { logoSvg: GEMINI_LOGO_SVG, logoDataUri: GEMINI_LOGO_DATA_URI },
      chatgpt: { logoSvg: typeof OPENAI_LOGO_SVG !== "undefined" ? OPENAI_LOGO_SVG : MINIMAX_LOGO_SVG, logoDataUri: typeof OPENAI_LOGO_DATA_URI !== "undefined" ? OPENAI_LOGO_DATA_URI : MINIMAX_LOGO_DATA_URI },
      opencode: { logoSvg: OPENCODE_LOGO_SVG, logoDataUri: OPENCODE_LOGO_DATA_URI },
      freebuff: {
        logoSvg: typeof FREEBUFF_LOGO_SVG !== "undefined" ? FREEBUFF_LOGO_SVG : OPENCODE_LOGO_SVG,
        logoDataUri: typeof FREEBUFF_LOGO_DATA_URI !== "undefined" ? FREEBUFF_LOGO_DATA_URI : OPENCODE_LOGO_DATA_URI,
      },
      deepseek: { logoSvg: typeof DEEPSEEK_LOGO_SVG !== "undefined" ? DEEPSEEK_LOGO_SVG : MINIMAX_LOGO_SVG, logoDataUri: typeof DEEPSEEK_LOGO_DATA_URI !== "undefined" ? DEEPSEEK_LOGO_DATA_URI : MINIMAX_LOGO_DATA_URI },
      qwen: { logoSvg: typeof QWEN_LOGO_SVG !== "undefined" ? QWEN_LOGO_SVG : OPENCODE_LOGO_SVG, logoDataUri: typeof QWEN_LOGO_DATA_URI !== "undefined" ? QWEN_LOGO_DATA_URI : OPENCODE_LOGO_DATA_URI },
      glm: { logoSvg: typeof GLM_LOGO_SVG !== "undefined" ? GLM_LOGO_SVG : OPENCODE_LOGO_SVG, logoDataUri: typeof GLM_LOGO_DATA_URI !== "undefined" ? GLM_LOGO_DATA_URI : OPENCODE_LOGO_DATA_URI },
      mistral: { logoSvg: typeof MISTRAL_LOGO_SVG !== "undefined" ? MISTRAL_LOGO_SVG : OPENCODE_LOGO_SVG, logoDataUri: typeof MISTRAL_LOGO_DATA_URI !== "undefined" ? MISTRAL_LOGO_DATA_URI : OPENCODE_LOGO_DATA_URI },
      kali: { logoSvg: KALI_LOGO_SVG, logoDataUri: KALI_LOGO_DATA_URI },
    };
    const pickAssets = (pid, mId) => {
      const family =
        typeof resolveModelFamily === "function"
          ? resolveModelFamily(pid, mId)
          : /deepseek/i.test(String(mId || ""))
            ? "deepseek"
            : pid;
      const familyAssets =
        family && typeof getFamilyLogoAssets === "function" ? getFamilyLogoAssets(family) : null;
      const assets =
        (family && providerAssets[family]) ||
        familyAssets ||
        (pid && providerAssets[pid]) ||
        providerAssets.minimax;
      const providerKinds = new Set(["claude", "aistudio", "geminiweb", "gemini", "chatgpt", "openai", "opencode", "freebuff", "minimax"]);
      const kind =
        family && !providerKinds.has(family)
          ? family
          : pid || family || "minimax";
      return { assets, kind };
    };

    const rawProvMatch = normalizedId.match(/^raw@(minimax|claude|aistudio|geminiweb|chatgpt|opencode|freebuff):(.*)$/i);
    if (rawProvMatch) {
      const pid = rawProvMatch[1].toLowerCase();
      const mId = rawProvMatch[2].trim();
      const base = getPersonaBaseLabel(state, `${pid}:${mId}`);
      const { assets, kind } = pickAssets(pid, `${base} ${mId}`);
      return {
        label: levelLabel ? `${base} ${levelLabel}` : base,
        baseLabel: base,
        effortLabel: levelLabel,
        logoSvg: assets.logoSvg,
        logoDataUri: assets.logoDataUri,
        kind,
        thinkingLevel: activeLevel,
      };
    }

    const matchPersona = (state?.personas || []).find((p) => normalizedId.startsWith(`${p.id}@`));
    const fallbackPersonaMatch = !matchPersona && !normalizedId.startsWith("raw@") ? normalizedId.match(/^([^@]+)@(.+)$/) : null;
    if (matchPersona || fallbackPersonaMatch) {
      const baseVal = normalizedId.endsWith("@native") ? "native" : normalizedId.replace(/^[^@]+@/, "");
      const base = getPersonaBaseLabel(state, baseVal);
      const baseLabel = matchPersona
        ? matchPersona.name
        : fallbackPersonaMatch[1]
            .split(/[-_]+/)
            .filter(Boolean)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" ");
      const effortLabel = levelLabel ? `${base} ${levelLabel}` : base;
      return {
        label: levelLabel ? `${baseLabel} ${base} ${levelLabel}` : `${baseLabel} ${base}`,
        baseLabel,
        effortLabel,
        logoSvg: KALI_LOGO_SVG,
        logoDataUri: KALI_LOGO_DATA_URI,
        kind: "kali",
        thinkingLevel: activeLevel,
      };
    }

    const bareProvMatch = normalizedId.match(/^(minimax|claude|aistudio|geminiweb|chatgpt|opencode|freebuff):(.*)$/i);
    if (bareProvMatch) {
      const pid = bareProvMatch[1].toLowerCase();
      const mId = bareProvMatch[2].trim();
      const base = getPersonaBaseLabel(state, `${pid}:${mId}`);
      const { assets, kind } = pickAssets(pid, mId);
      return {
        label: levelLabel ? `${base} ${levelLabel}` : base,
        baseLabel: base,
        effortLabel: levelLabel,
        logoSvg: assets.logoSvg,
        logoDataUri: assets.logoDataUri,
        kind,
        thinkingLevel: activeLevel,
      };
    }

    const humanized = humanizeModelId("minimax", normalizedId);
    const { assets, kind } = pickAssets("", normalizedId);
    return {
      label: levelLabel ? `${humanized} ${levelLabel}` : humanized,
      baseLabel: humanized,
      effortLabel: levelLabel,
      logoSvg: assets.logoSvg,
      logoDataUri: assets.logoDataUri,
      kind,
      thinkingLevel: activeLevel,
    };
  }

  function findFirstTextNode(root) {
    if (!root) return null;
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (
          node.parentElement &&
          node.parentElement.closest?.(
            'svg, .google-symbols, [data-agy-orch-family-icon="1"], [data-agy-hidden-orig-icon-wrapper="1"]'
          )
        ) {
          continue;
        }
        if ((node.nodeValue || "").trim()) return node;
      }
    } catch {}
    return null;
  }

  let cachedNativeGeminiIconSrc = "";
  let preloadedNativeGeminiImg = null;

  function syncComposerModelTriggerLabel(opts = null) {
    const writerState =
      syncComposerModelTriggerLabel._state ||
      (syncComposerModelTriggerLabel._state = {
        writeGen: 0,
      });
    const requestedGen =
      opts && typeof opts === "object" && Number.isFinite(Number(opts.generation))
        ? Number(opts.generation)
        : null;
    if (requestedGen !== null) {
      if (requestedGen < writerState.writeGen) return;
      writerState.writeGen = requestedGen;
    } else {
      writerState.writeGen += 1;
    }
    if (typeof composerTriggerWriteGen === "number" && writerState.writeGen > composerTriggerWriteGen) {
      composerTriggerWriteGen = writerState.writeGen;
    }

    const modelBtn =
      document.querySelector('button[data-testid="model-selector-trigger"]') ||
      document
        .querySelector('.surface-composer-card, [data-agy-role="composer"]')
        ?.querySelector('button[aria-haspopup="listbox"], button[aria-haspopup="menu"]');
    const curConvId = getActiveConversationId(modelBtn);
    if (isModEnabled("personaMod") && (!cachedPersonaState || typeof cachedPersonaState !== "object")) {
      const pinOnly = typeof getPinnedOrchestratorVariant === "function" ? getPinnedOrchestratorVariant(curConvId) : null;
      if (!pinOnly) {
        return;
      }
    }
    const isTransientUnmountedEmpty = (!modelBtn || !modelBtn.isConnected) && !curConvId && Boolean(lastActiveConversationId);
    if (!isTransientUnmountedEmpty && curConvId !== lastActiveConversationId && isModEnabled("personaMod")) {
      const prevConvId = lastActiveConversationId;
      lastActiveConversationId = curConvId;
      const hit = getCachedPersonaStateForConv(curConvId);
      let promotedNewThread = false;
      if (hit) {
        cachedPersonaState = hit;
      } else if (cachedPersonaState && typeof cachedPersonaState === "object") {
        const tvMap =
          cachedPersonaState.threadVariants && typeof cachedPersonaState.threadVariants === "object"
            ? cachedPersonaState.threadVariants
            : latestConfig?.personaMod?.threadVariants && typeof latestConfig.personaMod.threadVariants === "object"
              ? latestConfig.personaMod.threadVariants
              : {};
        const tv = curConvId && tvMap[curConvId] && typeof tvMap[curConvId] === "object" ? tvMap[curConvId] : null;
        if (curConvId) {
          if (prevConvId === "" && !tv) {
            const rawPending =
              cachedPersonaState.pendingNewThreadVariant || latestConfig?.personaMod?.pendingNewThreadVariant || null;
            const age = rawPending ? Date.now() - Number(rawPending.updatedAtMs || 0) : Infinity;
            const freshPending =
              rawPending &&
              typeof rawPending.activeVariantId === "string" &&
              rawPending.activeVariantId.trim() &&
              age >= 0 &&
              age < 10 * 60_000;
            const pinForNew = typeof getPinnedOrchestratorVariant === "function" ? getPinnedOrchestratorVariant("") : null;
            const promotedVariant = String(
              cachedPersonaState.activeVariantId ||
                (freshPending ? rawPending.activeVariantId : "") ||
                pinForNew?.activeVariantId ||
                ""
            ).trim();
            const promotedThinking = String(
              cachedPersonaState.thinkingLevel ||
                (freshPending ? rawPending.thinkingLevel : "") ||
                pinForNew?.thinkingLevel ||
                ""
            ).trim();
            if (promotedVariant) {
              promotedNewThread = true;
              const nextTvMap = {
                ...tvMap,
                [curConvId]: {
                  activeVariantId: promotedVariant,
                  thinkingLevel: promotedThinking,
                  updatedAtMs: Date.now(),
                },
              };
              cachedPersonaState = {
                ...cachedPersonaState,
                conversationId: curConvId,
                activeVariantId: promotedVariant,
                thinkingLevel: promotedThinking,
                pendingNewThreadVariant: null,
                threadVariants: nextTvMap,
                lastRoute: null,
              };
              if (typeof setPinnedOrchestratorVariant === "function") {
                setPinnedOrchestratorVariant(curConvId, promotedVariant, promotedThinking);
              }
              void savePersonaConfigPatch({
                conversationId: curConvId,
                activeVariantId: promotedVariant,
                thinkingLevel: promotedThinking,
              }).catch(() => {});
            }
          }
          if (!promotedNewThread) {
            const pinForConv = typeof getPinnedOrchestratorVariant === "function" ? getPinnedOrchestratorVariant(curConvId) : null;
            const tvAv = tv && typeof tv.activeVariantId === "string" ? tv.activeVariantId.trim() : "";
            const tvTs = Number(tv?.updatedAtMs || 0);
            const usePin = Boolean(pinForConv && (!tvAv && (!tv || !tvTs || pinForConv.updatedAtMs >= tvTs)));
            cachedPersonaState = {
              ...cachedPersonaState,
              conversationId: curConvId,
              activeVariantId: tvAv || (usePin ? pinForConv.activeVariantId : ""),
              thinkingLevel: tvAv
                ? (typeof tv.thinkingLevel === "string" ? tv.thinkingLevel.trim() : "")
                : usePin
                  ? pinForConv.thinkingLevel
                  : "",
              lastRoute: null,
            };
          }
        } else {
          const rawPending =
            cachedPersonaState.pendingNewThreadVariant || latestConfig?.personaMod?.pendingNewThreadVariant || null;
          const age = rawPending ? Date.now() - Number(rawPending.updatedAtMs || 0) : Infinity;
          const fresh =
            rawPending &&
            typeof rawPending.activeVariantId === "string" &&
            rawPending.activeVariantId.trim() &&
            age >= 0 &&
            age < 10 * 60_000;
          const pinForNew = typeof getPinnedOrchestratorVariant === "function" ? getPinnedOrchestratorVariant("") : null;
          cachedPersonaState = {
            ...cachedPersonaState,
            conversationId: "",
            activeVariantId: fresh ? rawPending.activeVariantId.trim() : pinForNew?.activeVariantId || "",
            thinkingLevel:
              fresh && typeof rawPending.thinkingLevel === "string"
                ? rawPending.thinkingLevel.trim()
                : pinForNew?.thinkingLevel || "",
            lastRoute: null,
          };
        }
      }
      if (!promotedNewThread && (!personaStatePromise || personaStateInFlightConvId !== curConvId)) {
        personaStateInFlightConvId = curConvId;
        const p = refreshPersonaStateCache(curConvId).finally(() => {
          if (personaStatePromise === p) {
            personaStatePromise = null;
            personaStateInFlightConvId = null;
          }
        });
        personaStatePromise = p;
      }
    }

    const pinnedFallback =
      isModEnabled("personaMod") && typeof getPinnedOrchestratorVariant === "function"
        ? getPinnedOrchestratorVariant(curConvId)
        : null;
    const activeId = isModEnabled("personaMod")
      ? (cachedPersonaState?.activeVariantId || pinnedFallback?.activeVariantId || "")
      : "";
    const activeInfo = resolvePersonaDisplayInfo(cachedPersonaState, activeId);

    const findNativeFamilyIconSrc = (family, excludeEl = null) => {
      if (family !== "gemini" || typeof document === "undefined" || typeof document.querySelectorAll !== "function") {
        return "";
      }
      const rows = document.querySelectorAll(
        '[data-testid="model-selector-item"], [data-testid="model-selector-effort-group-row"], [role="menuitem"]'
      );
      for (const row of rows) {
        if (!row || row === excludeEl || row.contains?.(excludeEl)) continue;
        if (row.getAttribute?.("data-agy-persona-option") === "1") continue;
        if (row.getAttribute?.("data-testid") === "model-selector-orchestrator") continue;
        const img = row.querySelector?.('img[data-testid="model-selector-icon"]');
        if (!img || img.getAttribute?.("data-agy-orch-family-icon") === "1") continue;
        if (img.getAttribute?.("data-agy-model-logo")) continue;
        const src = (img.dataset?.agyOrigSrc !== undefined ? img.dataset.agyOrigSrc : img.getAttribute?.("src")) || "";
        if (!src || src === GEMINI_LOGO_DATA_URI || src === AISTUDIO_LOGO_DATA_URI) continue;
        const rowText = (row.textContent || "").trim();
        const rowFamily = typeof resolveModelFamily === "function" ? resolveModelFamily("", rowText) : "";
        if (rowFamily === "gemini") {
          if (src !== cachedNativeGeminiIconSrc) {
            cachedNativeGeminiIconSrc = src;
            try {
              if (typeof Image === "function") {
                preloadedNativeGeminiImg = new Image();
                preloadedNativeGeminiImg.decoding = "sync";
                preloadedNativeGeminiImg.src = src;
              }
            } catch {}
          }
          return src;
        }
      }
      return cachedNativeGeminiIconSrc || "";
    };

    const resolveNativeOrchIconInfo = (containerEl, fallbackLabel = "") => {
      const candidates = [
        containerEl?.querySelector?.('[data-testid="model-selector-orchestrator-model"]')?.textContent || "",
        containerEl?.getAttribute?.("data-model-label") || "",
        containerEl?.getAttribute?.("aria-label") || "",
        fallbackLabel || "",
      ];
      for (const raw of candidates) {
        const cleaned = String(raw || "").replace(/^\s*orchestrator\b[\s:·\-]*/i, "").trim();
        if (!cleaned) continue;
        const family = typeof resolveModelFamily === "function" ? resolveModelFamily("", cleaned) : "";
        if (!family) continue;
        const nativeSrc = findNativeFamilyIconSrc(family, containerEl);
        const assets = typeof getFamilyLogoAssets === "function" ? getFamilyLogoAssets(family) : null;
        if (nativeSrc) {
          return { kind: family, logoSvg: assets?.logoSvg || "", logoDataUri: nativeSrc };
        }
        if (assets?.logoDataUri) {
          return { kind: family, logoSvg: assets.logoSvg, logoDataUri: assets.logoDataUri };
        }
      }
      return null;
    };

    const applyModelIconToImgs = (imgs, info) => {
      for (const ic of imgs) {
        if (ic.getAttribute?.("data-agy-orch-family-icon") === "1") continue;
        if (!info) {
          if (ic.dataset?.agyOrigSrc !== undefined) {
            if (ic.getAttribute("src") !== ic.dataset.agyOrigSrc) {
              ic.setAttribute("src", ic.dataset.agyOrigSrc);
            }
            delete ic.dataset.agyOrigSrc;
          }
          if (ic.getAttribute?.("data-agy-model-logo")) {
            ic.removeAttribute?.("data-agy-model-logo");
          }
        } else if (info.logoDataUri) {
          if (ic.dataset && ic.dataset.agyOrigSrc === undefined) {
            ic.dataset.agyOrigSrc = ic.getAttribute("src") || "";
          }
          if (ic.getAttribute("src") !== info.logoDataUri) {
            ic.setAttribute("src", info.logoDataUri);
          }
          if (info.kind) {
            ic.setAttribute?.("data-agy-model-logo", info.kind);
          }
        }
      }
    };

    const findOrchLabelAnchor = (containerEl) => {
      const triggerLabel = containerEl.querySelector?.('[data-testid="model-selector-trigger-label"]');
      if (triggerLabel) return triggerLabel;
      const markedHost = containerEl.querySelector?.('[data-agy-orch-label-host="1"]');
      if (markedHost) return markedHost;
      const orchSub = containerEl.querySelector?.('[data-testid="model-selector-orchestrator-model"]');
      const candidates = Array.from(containerEl.querySelectorAll?.("span, div") || []);
      for (const el of candidates) {
        if (el === orchSub || el.contains?.(orchSub)) continue;
        if (el.getAttribute?.("data-agy-hidden-orig-icon") === "1") continue;
        if (el.getAttribute?.("data-agy-hidden-orig-icon-wrapper") === "1") continue;
        const txt = (el.textContent || "").trim();
        const nonIconChildren = Array.from(el.children || []).filter(
          (ch) => ch.getAttribute?.("data-agy-orch-family-icon") !== "1"
        );
        if (/^orchestrator\b/i.test(txt) && nonIconChildren.length === 0) {
          return el;
        }
      }
      return null;
    };

    const placeOrchIconBeforeLabel = (containerEl, imgEl, fallbackAnchor) => {
      const labelEl = findOrchLabelAnchor(containerEl);
      const fallbackFollowsLabel = Boolean(
        labelEl &&
        fallbackAnchor &&
        typeof fallbackAnchor.compareDocumentPosition === "function" &&
        (fallbackAnchor.compareDocumentPosition(labelEl) & 2)
      );
      if (labelEl && (fallbackFollowsLabel || !fallbackAnchor || labelEl.getAttribute?.("data-testid") === "model-selector-trigger-label" || labelEl.parentNode)) {
        if (labelEl.getAttribute?.("data-agy-orch-label-host") !== "1") {
          labelEl.setAttribute?.("data-agy-orch-label-host", "1");
        }
        if (imgEl.parentNode !== labelEl || labelEl.firstChild !== imgEl) {
          labelEl.insertBefore(imgEl, labelEl.firstChild || null);
        }
        return true;
      }
      if (!fallbackAnchor || !fallbackAnchor.parentNode) return false;
      if (imgEl.nextSibling !== fallbackAnchor || imgEl.parentNode !== fallbackAnchor.parentNode) {
        fallbackAnchor.parentNode.insertBefore(imgEl, fallbackAnchor);
      }
      return true;
    };

    const isIconOnlyWrapper = (el, containerEl) => {
      if (!el || el === containerEl || el === document.body) return false;
      if (el.getAttribute?.("data-agy-orch-label-host") === "1") return false;
      if (el.getAttribute?.("data-testid") === "model-selector-trigger-label") return false;
      if (el.getAttribute?.("data-testid") === "model-selector-orchestrator-model") return false;
      if ((el.textContent || "").trim()) return false;
      const tag = String(el.tagName || "").toLowerCase();
      if (tag !== "span" && tag !== "div" && tag !== "i") return false;
      const children = Array.from(el.children || []);
      return (
        children.length > 0 &&
        children.every(
          (ch) =>
            ch.getAttribute?.("data-agy-hidden-orig-icon") === "1" ||
            ch.getAttribute?.("data-agy-orch-family-icon") === "1" ||
            String(ch.tagName || "").toLowerCase() === "svg"
        )
      );
    };

    const hideOrigIconWrappers = (svgEl, containerEl) => {
      if (!svgEl || !containerEl) return;
      let parent = svgEl.parentNode;
      while (isIconOnlyWrapper(parent, containerEl)) {
        parent.setAttribute?.("data-agy-hidden-orig-icon-wrapper", "1");
        if (parent.style) parent.style.display = "none";
        parent = parent.parentNode;
      }
    };

    const restoreOrigIconWrappers = (containerEl) => {
      if (!containerEl?.querySelectorAll) return;
      for (const wrap of containerEl.querySelectorAll('[data-agy-hidden-orig-icon-wrapper="1"]')) {
        if (wrap.style) wrap.style.display = "";
        wrap.removeAttribute?.("data-agy-hidden-orig-icon-wrapper");
      }
    };

    const syncFallbackSvgIcon = (containerEl, hasNativeImg, info) => {
      if (!containerEl) return;
      const existingInjected = containerEl.querySelector?.('[data-agy-orch-family-icon="1"]') || null;
      const hiddenSvg = containerEl.querySelector?.('svg[data-agy-hidden-orig-icon="1"]') || null;
      const useInlineSvg = Boolean(info?.logoSvg && (!info.logoDataUri || /^data:image\/svg\+xml/i.test(info.logoDataUri)));
      if (!info || (!info.logoDataUri && !info.logoSvg) || hasNativeImg) {
        if (hiddenSvg) {
          if (hiddenSvg.style) hiddenSvg.style.display = "";
          hiddenSvg.removeAttribute?.("data-agy-hidden-orig-icon");
        }
        restoreOrigIconWrappers(containerEl);
        if (existingInjected && existingInjected.style) {
          existingInjected.style.display = "none";
        }
        return;
      }
      if (hiddenSvg) {
        hideOrigIconWrappers(hiddenSvg, containerEl);
      }
      // Hide empty native n2(reserveSlot: true) spacer (span[data-icon][aria-hidden="true"])
      // so the injected Orchestrator icon aligns flush with model-selector-item rows.
      for (const spacer of containerEl.querySelectorAll?.('span[data-icon][aria-hidden="true"]') || []) {
        if ((spacer.textContent || "").trim() || (spacer.children && spacer.children.length > 0)) continue;
        spacer.setAttribute?.("data-agy-hidden-orig-icon-wrapper", "1");
        if (spacer.style) spacer.style.display = "none";
      }
      const svgKey = useInlineSvg ? `${info.kind || ""}:${info.logoSvg.length}` : "";
      if (existingInjected) {
        const tag = String(existingInjected.tagName || "").toLowerCase();
        if (useInlineSvg && tag === "span") {
          if (existingInjected.getAttribute("data-agy-orch-svg-key") !== svgKey) {
            existingInjected.innerHTML = typeof uniqueLogoSvg === "function" ? uniqueLogoSvg(info.logoSvg) : info.logoSvg;
            existingInjected.setAttribute("data-agy-orch-svg-key", svgKey);
          }
          if (info.kind && existingInjected.getAttribute("data-agy-model-logo") !== info.kind) {
            existingInjected.setAttribute("data-agy-model-logo", info.kind);
          }
          if (existingInjected.style) {
            if (existingInjected.style.display !== "inline-flex") existingInjected.style.display = "inline-flex";
            if (existingInjected.style.width !== "14px") existingInjected.style.width = "14px";
            if (existingInjected.style.height !== "14px") existingInjected.style.height = "14px";
            if (existingInjected.style.marginLeft !== "0px" && existingInjected.style.marginLeft !== "0") existingInjected.style.marginLeft = "0";
            if (existingInjected.style.marginRight !== "4px") existingInjected.style.marginRight = "4px";
            if (existingInjected.style.flexShrink !== "0") existingInjected.style.flexShrink = "0";
            if (existingInjected.style.alignItems !== "center") existingInjected.style.alignItems = "center";
            if (existingInjected.style.justifyContent !== "center") existingInjected.style.justifyContent = "center";
            if (existingInjected.style.verticalAlign !== "middle") existingInjected.style.verticalAlign = "middle";
          }
          placeOrchIconBeforeLabel(containerEl, existingInjected, hiddenSvg || null);
          return;
        }
        if (!useInlineSvg && tag === "img") {
          if (existingInjected.getAttribute("src") !== info.logoDataUri) {
            existingInjected.setAttribute("src", info.logoDataUri);
          }
          if (info.kind && existingInjected.getAttribute("data-agy-model-logo") !== info.kind) {
            existingInjected.setAttribute("data-agy-model-logo", info.kind);
          }
          if (existingInjected.style) {
            if (existingInjected.style.display !== "inline-block") existingInjected.style.display = "inline-block";
            if (existingInjected.style.marginLeft !== "0px" && existingInjected.style.marginLeft !== "0") existingInjected.style.marginLeft = "0";
            if (existingInjected.style.marginRight !== "4px") existingInjected.style.marginRight = "4px";
            if (existingInjected.style.flexShrink !== "0") existingInjected.style.flexShrink = "0";
            if (existingInjected.style.objectFit !== "contain") existingInjected.style.objectFit = "contain";
            if (existingInjected.style.verticalAlign !== "middle") existingInjected.style.verticalAlign = "middle";
          }
          placeOrchIconBeforeLabel(containerEl, existingInjected, hiddenSvg || null);
          return;
        }
        existingInjected.remove();
      }
      const svgs = Array.from(containerEl.querySelectorAll?.("svg") || []);
      const candidateSvg = svgs.find(
        (sv) =>
          !sv.classList?.contains?.("google-symbols") &&
          !sv.closest?.(".google-symbols") &&
          !sv.getAttribute?.("data-agy-model-logo") &&
          sv.getAttribute?.("aria-label") !== "chevron" &&
          !/chevron/i.test(sv.getAttribute?.("class") || "")
      );
      const labelEl = findOrchLabelAnchor(containerEl);
      if ((!candidateSvg || !candidateSvg.parentNode) && !labelEl) return;
      if (typeof document.createElement !== "function") return;
      let iconEl;
      if (useInlineSvg) {
        iconEl = document.createElement("span");
        iconEl.setAttribute("data-agy-orch-family-icon", "1");
        iconEl.setAttribute("data-agy-orch-svg-key", svgKey);
        if (info.kind) iconEl.setAttribute("data-agy-model-logo", info.kind);
        iconEl.setAttribute("aria-hidden", "true");
        iconEl.className = "shrink-0 select-none agy-orch-family-icon";
        iconEl.style.cssText =
          "display:inline-flex;width:14px;height:14px;align-items:center;justify-content:center;flex-shrink:0;margin-left:0;margin-right:4px;vertical-align:middle;";
        iconEl.innerHTML = typeof uniqueLogoSvg === "function" ? uniqueLogoSvg(info.logoSvg) : info.logoSvg;
      } else {
        iconEl = document.createElement("img");
        iconEl.decoding = "sync";
        iconEl.loading = "eager";
        iconEl.setAttribute("src", info.logoDataUri);
        iconEl.setAttribute("data-agy-orch-family-icon", "1");
        if (info.kind) iconEl.setAttribute("data-agy-model-logo", info.kind);
        iconEl.setAttribute("aria-hidden", "true");
        iconEl.setAttribute("alt", "");
        iconEl.setAttribute("width", "14");
        iconEl.setAttribute("height", "14");
        iconEl.setAttribute("draggable", "false");
        iconEl.className = "shrink-0 select-none agy-orch-family-icon";
        iconEl.style.cssText =
          "display:inline-block;width:14px;height:14px;object-fit:contain;flex-shrink:0;margin-left:0;margin-right:4px;vertical-align:middle;";
      }
      if (candidateSvg) {
        candidateSvg.setAttribute?.("data-agy-hidden-orig-icon", "1");
        if (candidateSvg.style) candidateSvg.style.display = "none";
        hideOrigIconWrappers(candidateSvg, containerEl);
      }
      placeOrchIconBeforeLabel(containerEl, iconEl, candidateSvg || null);
    };

    // Mutate only Text.nodeValue in place so React never throws removeChild on unmount/rerender.
    const syncedOrchRows = new Set();
    const orchSubNodes = document.querySelectorAll('[data-testid="model-selector-orchestrator-model"]');
    for (const sub of orchSubNodes) {
      const tNode = findFirstTextNode(sub);
      if (tNode) {
        if (!activeInfo) {
          if (sub.dataset?.agyOrigOrchSubText !== undefined) {
            const lastOrchSub = sub.dataset.agyLastInjectedOrchSubText;
            if (lastOrchSub !== undefined && tNode.nodeValue === lastOrchSub) {
              tNode.nodeValue = sub.dataset.agyOrigOrchSubText;
            }
            delete sub.dataset.agyOrigOrchSubText;
          }
          if (sub.dataset?.agyLastInjectedOrchSubText !== undefined) {
            delete sub.dataset.agyLastInjectedOrchSubText;
          }
        } else {
          if (sub.dataset.agyOrigOrchSubText === undefined && tNode.nodeValue) {
            sub.dataset.agyOrigOrchSubText = tNode.nodeValue;
          }
          if (activeInfo.label && tNode.nodeValue !== activeInfo.label) {
            tNode.nodeValue = activeInfo.label;
          }
          if (activeInfo.label && sub.dataset.agyLastInjectedOrchSubText !== activeInfo.label) {
            sub.dataset.agyLastInjectedOrchSubText = activeInfo.label;
          }
        }
      }
      const orchRow = sub.closest?.(
        '[data-testid="model-selector-orchestrator"], [data-testid="orchestrator-picker-row"], [role="menuitem"], button'
      );
      if (orchRow) syncedOrchRows.add(orchRow);
      const orchImgs = orchRow?.querySelectorAll?.('img[data-testid="model-selector-icon"], img') || [];
      const orchIconInfo =
        activeInfo ||
        resolveNativeOrchIconInfo(orchRow, sub.dataset?.agyOrigOrchSubText || sub.textContent || "");
      applyModelIconToImgs(orchImgs, orchIconInfo);
      const hasNativeOrchImg = Array.from(orchImgs).some(
        (ic) => ic.getAttribute?.("data-agy-orch-family-icon") !== "1"
      );
      syncFallbackSvgIcon(orchRow, hasNativeOrchImg, orchIconInfo);
    }
    for (const orchRow of document.querySelectorAll?.('[data-testid="model-selector-orchestrator"]') || []) {
      if (syncedOrchRows.has(orchRow)) continue;
      const orchImgs = orchRow?.querySelectorAll?.('img[data-testid="model-selector-icon"], img') || [];
      const orchIconInfo = activeInfo || resolveNativeOrchIconInfo(orchRow, orchRow?.textContent || "");
      applyModelIconToImgs(orchImgs, orchIconInfo);
      const hasNativeOrchImg = Array.from(orchImgs).some(
        (ic) => ic.getAttribute?.("data-agy-orch-family-icon") !== "1"
      );
      syncFallbackSvgIcon(orchRow, hasNativeOrchImg, orchIconInfo);
    }

    if (!modelBtn) return;

    const labelEl = modelBtn.querySelector?.('[data-testid="model-selector-trigger-label"]') || modelBtn;
    const textNode = findFirstTextNode(labelEl);
    if (!textNode) return;

    const lr = cachedPersonaState?.lastRoute;
    if (lr && lr.model) {
      if (modelBtn.dataset && modelBtn.dataset.agyOrigTitle === undefined) {
        modelBtn.dataset.agyOrigTitle = modelBtn.getAttribute?.("title") || "";
      }
      const lrParts = [];
      if (lr.provider) lrParts.push(lr.provider);
      if (lr.thinkingLevel) lrParts.push(lr.thinkingLevel);
      const nextTitle = lrParts.length > 0 ? `Last routed: ${lr.model} (${lrParts.join(", ")})` : `Last routed: ${lr.model}`;
      if (modelBtn.getAttribute?.("title") !== nextTitle) {
        modelBtn.setAttribute?.("title", nextTitle);
      }
    } else if (modelBtn.dataset?.agyOrigTitle !== undefined) {
      if (modelBtn.dataset.agyOrigTitle) {
        modelBtn.setAttribute?.("title", modelBtn.dataset.agyOrigTitle);
      } else {
        modelBtn.removeAttribute?.("title");
      }
      delete modelBtn.dataset.agyOrigTitle;
    }

    const nativeImgs = modelBtn.querySelectorAll('img[data-testid="model-selector-icon"]');

    const restoreHiddenEffortSpans = () => {
      for (const el of modelBtn.querySelectorAll?.('[data-agy-hidden-for-persona="1"]') || []) {
        if (el.style) el.style.display = "";
        delete el.dataset.agyHiddenForPersona;
      }
      for (const el of modelBtn.querySelectorAll?.("[data-agy-orig-span-text]") || []) {
        const spNode = findFirstTextNode(el);
        const lastSpan = el.dataset.agyLastInjectedSpanText;
        if (spNode && lastSpan !== undefined && spNode.nodeValue === lastSpan) {
          spNode.nodeValue = el.dataset.agyOrigSpanText;
        }
        delete el.dataset.agyOrigSpanText;
        delete el.dataset.agyLastInjectedSpanText;
      }
      for (const el of modelBtn.querySelectorAll?.("[data-agy-last-injected-span-text]") || []) {
        delete el.dataset.agyLastInjectedSpanText;
      }
    };

    if (!activeInfo) {
      restoreHiddenEffortSpans();
      const nativeAttrLabel = (modelBtn.getAttribute?.("data-model-label") || "").trim();
      const nativeAriaLabel = (modelBtn.getAttribute?.("aria-label") || "").trim();
      const nativeText = (modelBtn.textContent || textNode.nodeValue || "").trim();
      const isNativeOrchestrator = /^orchestrator\b/i.test(
        nativeAttrLabel || nativeAriaLabel || nativeText
      );
      if (!isNativeOrchestrator && modelBtn.dataset?.agyOrchPinned) {
        delete modelBtn.dataset.agyOrchPinned;
      }
      const nativeOrchIconInfo = isNativeOrchestrator
        ? resolveNativeOrchIconInfo(modelBtn, `${nativeAttrLabel} ${nativeAriaLabel} ${nativeText}`)
        : null;
      if (nativeOrchIconInfo) {
        applyModelIconToImgs(nativeImgs, nativeOrchIconInfo);
        const hasNativeTriggerImg = Array.from(nativeImgs).some(
          (ic) => ic.getAttribute?.("data-agy-orch-family-icon") !== "1"
        );
        syncFallbackSvgIcon(modelBtn, hasNativeTriggerImg, nativeOrchIconInfo);
      } else {
        applyModelIconToImgs(nativeImgs, null);
        syncFallbackSvgIcon(modelBtn, false, null);
      }
      if (modelBtn.dataset?.agyOrigModelText !== undefined) {
        const origRestore = modelBtn.dataset.agyOrigModelText;
        const lastText = modelBtn.dataset.agyLastInjectedText;
        if (
          lastText !== undefined &&
          textNode.nodeValue === lastText &&
          String(origRestore || "").trim() &&
          textNode.nodeValue !== origRestore
        ) {
          textNode.nodeValue = origRestore;
        }
        delete modelBtn.dataset.agyOrigModelText;
      }
      if (modelBtn.dataset?.agyOrigAriaLabel !== undefined) {
        if (modelBtn.dataset.agyOrigAriaLabel) {
          modelBtn.setAttribute("aria-label", modelBtn.dataset.agyOrigAriaLabel);
        } else {
          modelBtn.removeAttribute?.("aria-label");
        }
        delete modelBtn.dataset.agyOrigAriaLabel;
      }
      if (modelBtn.dataset?.agyLastInjectedText) {
        delete modelBtn.dataset.agyLastInjectedText;
      }
      return;
    }

    // Hide any secondary native effort label span (e.g. "Medium") outside labelEl.
    for (const sp of modelBtn.querySelectorAll?.("span") || []) {
      if (sp === labelEl || sp.contains?.(labelEl) || labelEl.contains?.(sp)) continue;
      if (sp.querySelector?.('img[data-testid="model-selector-icon"], svg')) continue;
      const tid = sp.getAttribute?.("data-testid") || "";
      const txt = (sp.textContent || "").trim();
      const isEffortSpan =
        /effort/i.test(tid) ||
        /^(off|low|medium|high|max|minimal|xhigh|none|auto|fast|thinking)$/i.test(txt);
      if (isEffortSpan) {
        if (sp.dataset && sp.dataset.agyHiddenForPersona !== "1") sp.dataset.agyHiddenForPersona = "1";
        if (sp.style && sp.style.display !== "none") sp.style.display = "none";
      }
    }

    const curText = (textNode.nodeValue || "").trim();
    const attrLabel = (modelBtn.getAttribute?.("data-model-label") || "").trim();
    const lastInjected = modelBtn.dataset.agyLastInjectedText || "";
    const curIsOwnInjected =
      curText === lastInjected ||
      curText === activeInfo.label ||
      curText === `Orchestrator ${activeInfo.label}` ||
      (lastInjected === "Orchestrator" && curText === "Orchestrator");
    const curIsExternalChange = Boolean(curText) && !curIsOwnInjected;
    // Never stash attrLabel ("Orchestrator Gemini Neon") into agyOrigModelText:
    // restoring it would duplicate React's sibling planner <span>.
    if (modelBtn.dataset.agyOrigModelText === undefined && curText) {
      modelBtn.dataset.agyOrigModelText = textNode.nodeValue || curText;
    } else if (curIsExternalChange && curText) {
      modelBtn.dataset.agyOrigModelText = textNode.nodeValue || curText;
    }
    const origText = modelBtn.dataset.agyOrigModelText || curText;
    const hasOrchSubNode = Boolean(
      modelBtn.querySelector?.('[data-testid="model-selector-orchestrator-model"]')
    );
    const isOrchestrator =
      /^orchestrator\b/i.test(attrLabel) ||
      /^orchestrator\b/i.test(origText) ||
      hasOrchSubNode ||
      modelBtn.dataset?.agyOrchPinned === "1";

    // Handle Antigravity 2.42.0's nested <span class="opacity-70"> children inside labelEl
    // (span #1 = effort suffix va, span #2 = plannerLabel ka) without inserting/removing DOM nodes.
    // Exclude injected icon spans (data-agy-orch-family-icon) and hidden icon wrappers so the
    // inline SVG icon host is never mistaken for the planner/effort span or hidden.
    const labelSpans = Array.from(labelEl.querySelectorAll?.("span") || []).filter(
      (sp) =>
        sp.getAttribute?.("data-agy-orch-family-icon") !== "1" &&
        sp.getAttribute?.("data-agy-hidden-orig-icon-wrapper") !== "1" &&
        !sp.closest?.('[data-agy-orch-family-icon="1"]') &&
        !sp.querySelector?.('img[data-testid="model-selector-icon"], svg')
    );
    let nextText;
    if (isOrchestrator) {
      const plannerSpan = labelSpans.find((sp) => Boolean(findFirstTextNode(sp))) || null;
      if (plannerSpan) {
        nextText = "Orchestrator";
        for (const sp of labelSpans) {
          if (sp === plannerSpan) {
            if (sp.style && sp.style.display === "none") sp.style.display = "";
            if (sp.dataset?.agyHiddenForPersona) delete sp.dataset.agyHiddenForPersona;
            const spNode = findFirstTextNode(sp);
            if (spNode) {
              if (sp.dataset && sp.dataset.agyOrigSpanText === undefined) {
                sp.dataset.agyOrigSpanText = spNode.nodeValue || "";
              }
              const nextSub = ` ${activeInfo.label}`;
              if (activeInfo.label && spNode.nodeValue !== nextSub) {
                spNode.nodeValue = nextSub;
              }
              if (sp.dataset && sp.dataset.agyLastInjectedSpanText !== nextSub) {
                sp.dataset.agyLastInjectedSpanText = nextSub;
              }
            }
          } else {
            if (sp.dataset && sp.dataset.agyHiddenForPersona !== "1") sp.dataset.agyHiddenForPersona = "1";
            if (sp.style && sp.style.display !== "none") sp.style.display = "none";
          }
        }
      } else {
        nextText = `Orchestrator ${activeInfo.label}`;
        for (const sp of labelSpans) {
          if (sp.dataset && sp.dataset.agyHiddenForPersona !== "1") sp.dataset.agyHiddenForPersona = "1";
          if (sp.style && sp.style.display !== "none") sp.style.display = "none";
        }
      }
    } else {
      if (!activeInfo.effortLabel) {
        const derivedLevel = getActiveThinkingLevel(cachedPersonaState, activeId);
        const derivedLabel = derivedLevel && THINKING_LEVEL_LABELS[derivedLevel] ? THINKING_LEVEL_LABELS[derivedLevel] : "";
        if (derivedLabel) {
          activeInfo.effortLabel = `${activeInfo.baseLabel || ""} ${derivedLabel}`.trim();
        }
      }
      const effortSpan = activeInfo.effortLabel
        ? labelSpans.find((sp) => Boolean(findFirstTextNode(sp))) || null
        : null;
      if (effortSpan) {
        nextText = activeInfo.baseLabel || activeInfo.label;
        for (const sp of labelSpans) {
          if (sp === effortSpan) {
            if (sp.style && sp.style.display === "none") sp.style.display = "";
            if (sp.dataset?.agyHiddenForPersona) delete sp.dataset.agyHiddenForPersona;
            const spNode = findFirstTextNode(sp);
            if (spNode) {
              if (sp.dataset && sp.dataset.agyOrigSpanText === undefined) {
                sp.dataset.agyOrigSpanText = spNode.nodeValue || "";
              }
              const nextSub = ` ${activeInfo.effortLabel}`;
              if (activeInfo.effortLabel && spNode.nodeValue !== nextSub) {
                spNode.nodeValue = nextSub;
              }
              if (sp.dataset && sp.dataset.agyLastInjectedSpanText !== nextSub) {
                sp.dataset.agyLastInjectedSpanText = nextSub;
              }
            }
          } else {
            if (sp.dataset && sp.dataset.agyHiddenForPersona !== "1") sp.dataset.agyHiddenForPersona = "1";
            if (sp.style && sp.style.display !== "none") sp.style.display = "none";
          }
        }
      } else {
        nextText = activeInfo.label;
        for (const sp of labelSpans) {
          if (sp.dataset && sp.dataset.agyHiddenForPersona !== "1") sp.dataset.agyHiddenForPersona = "1";
          if (sp.style && sp.style.display !== "none") sp.style.display = "none";
        }
      }
    }

    const safeNextText = String(nextText || "").trim() ? nextText : (curText || origText);
    if (safeNextText && textNode.nodeValue !== safeNextText) {
      textNode.nodeValue = safeNextText;
    }
    if (safeNextText && modelBtn.dataset.agyLastInjectedText !== safeNextText) {
      modelBtn.dataset.agyLastInjectedText = safeNextText;
    }
    if (modelBtn.dataset && modelBtn.dataset.agyOrigAriaLabel === undefined) {
      modelBtn.dataset.agyOrigAriaLabel = modelBtn.getAttribute?.("aria-label") || "";
    }
    const ariaNext = isOrchestrator ? `Orchestrator ${activeInfo.label}` : activeInfo.label;
    if (modelBtn.getAttribute?.("aria-label") !== ariaNext) {
      modelBtn.setAttribute?.("aria-label", ariaNext);
    }

    applyModelIconToImgs(nativeImgs, activeInfo);
    const hasNativeTriggerImg = Array.from(nativeImgs).some(
      (ic) => ic.getAttribute?.("data-agy-orch-family-icon") !== "1"
    );
    syncFallbackSvgIcon(modelBtn, hasNativeTriggerImg, activeInfo);
  }

  function enhanceOpenModelDropdown(forceRefresh = false) {
    if (!isModEnabled("personaMod")) {
      closeAllModelFlyouts();
      return;
    }
    const popoverSet = new Set();
    for (const el of document.querySelectorAll('[role="listbox"], [role="menu"]')) {
      if (el.matches?.(MODEL_FLYOUT_SELECTOR) || el.closest?.(MODEL_FLYOUT_SELECTOR)) continue;
      popoverSet.add(el);
    }
    for (const orchEl of document.querySelectorAll?.('[data-testid="orchestrator-picker-default"], [data-testid="orchestrator-picker-row"]') || []) {
      const container =
        orchEl.closest?.('[role="menu"], [role="listbox"], [data-base-ui-portal], [data-radix-popper-content-wrapper], .agy-overlay') ||
        orchEl.parentElement;
      if (container && !container.matches?.(MODEL_FLYOUT_SELECTOR) && !container.closest?.(MODEL_FLYOUT_SELECTOR)) {
        popoverSet.add(container);
      }
    }
    const popovers = Array.from(popoverSet);
    if (popovers.length === 0 || !hasOpenModelSelector()) {
      closeAllModelFlyouts();
      return;
    }
    if (activeKaliFlyout && (!activeKaliFlyout.popEl?.isConnected || !activeKaliFlyout.row?.isConnected)) {
      closeAllModelFlyouts();
    }
    if (activeEffortFlyout && (!activeEffortFlyout.popEl?.isConnected || !activeEffortFlyout.row?.isConnected)) {
      closeActiveEffortFlyout();
    }
    if (!cachedPersonaState) {
      void ensurePersonaStateLoaded().then(() => enhanceOpenModelDropdown());
      return;
    }
    if (!cachedProvidersState) {
      void ensureProvidersStateLoaded().then(() => enhanceOpenModelDropdown(true));
    } else if (
      cachedProvidersState?.aistudio?.connected === true &&
      (!Array.isArray(cachedProvidersState.aistudio.catalog) || cachedProvidersState.aistudio.catalog.length === 0) &&
      !providersStatePromise &&
      Date.now() - (window.__agyLastAisCatalogRetryAt || 0) > 5000
    ) {
      window.__agyLastAisCatalogRetryAt = Date.now();
      void refreshProvidersStateCache().then(() => enhanceOpenModelDropdown(true));
    }
    const personas = Array.isArray(cachedPersonaState.personas) ? cachedPersonaState.personas : [];
    const catalog = Array.isArray(cachedPersonaState.catalog) ? cachedPersonaState.catalog : [];
    if (personas.length === 0 && catalog.length === 0) return;

    const openEffortFlyout = (rowEl, targetId, isActive, isOrchestratorSubmenu, popEl, focusFirst = false) => {
      if (!popEl?.isConnected || !rowEl?.isConnected || (typeof hasOpenModelSelector === "function" && !hasOpenModelSelector())) {
        closeAllModelFlyouts();
        return;
      }
      const levels = getAvailableThinkingLevels(cachedPersonaState, targetId);
      if (levels.length === 0) return;
      if (activeEffortFlyout?.row === rowEl && activeEffortFlyout.el?.isConnected) {
        clearEffortFlyoutCloseTimer();
        positionEffortFlyout(activeEffortFlyout.el, rowEl, popEl);
        if (focusFirst) {
          activeEffortFlyout.el.querySelector?.('[data-testid="agy-model-selector-effort-flyout-item"]')?.focus?.();
        }
        return;
      }
      closeActiveEffortFlyout();
      if (!popEl || !popEl.isConnected) return;

      const currentLevel = getActiveThinkingLevel(cachedPersonaState, targetId);
      const flyEl = document.createElement("div");
      flyEl.setAttribute("role", "menu");
      flyEl.setAttribute("aria-label", "Reasoning effort");
      flyEl.setAttribute("data-testid", "agy-model-selector-effort-flyout");
      flyEl.setAttribute("data-agy-effort-flyout", "1");
      flyEl.className =
        "agy-overlay surface-glass bg-card text-foreground rounded-[10px] border border-border shadow-md outline-none no-focus-ring scrollbar-none flex flex-col overflow-y-auto p-1 gap-px min-w-40 max-w-60 agy-effort-flyout";

      if (!isOrchestratorSubmenu) {
        const header = document.createElement("div");
        header.setAttribute("data-testid", "agy-model-selector-effort-header");
        header.className = "flex select-none items-center justify-between gap-1.5 px-2 py-1 text-sm font-medium text-muted-foreground";
        const headerLabel = document.createElement("span");
        headerLabel.className = "whitespace-nowrap";
        headerLabel.textContent = "Reasoning Effort";
        const infoIcon = document.createElement("span");
        infoIcon.setAttribute("data-testid", "agy-model-selector-effort-info");
        infoIcon.setAttribute("role", "img");
        const infoText = "Controls how much thinking the model uses before answering.";
        infoIcon.setAttribute("aria-label", infoText);
        infoIcon.setAttribute("title", infoText);
        infoIcon.className = "inline-flex shrink-0 cursor-default items-center text-muted-foreground hover:text-foreground";
        infoIcon.innerHTML = INFO_ICON_SVG;
        header.appendChild(headerLabel);
        header.appendChild(infoIcon);
        flyEl.appendChild(header);
      }

      const items = [];
      for (const lvl of levels) {
        const item = document.createElement("button");
        item.type = "button";
        item.setAttribute("role", "menuitem");
        item.setAttribute("tabindex", "-1");
        item.setAttribute("data-testid", "agy-model-selector-effort-flyout-item");
        item.setAttribute("data-effort", lvl);
        const isChecked = isActive && lvl === currentLevel;
        item.setAttribute("aria-selected", isChecked ? "true" : "false");
        item.className =
          "agy-overlay-item agy-effort-flyout-item group w-full pr-2 pl-2 text-left text-compact cursor-pointer outline-none no-focus-ring transition-colors select-none flex items-center justify-between rounded-md py-1 gap-1.5 text-secondary-foreground hover:bg-secondary hover:text-foreground focus:bg-secondary focus:text-foreground" +
          (isChecked ? " text-foreground" : "");

        const lbl = document.createElement("span");
        lbl.setAttribute("data-testid", "agy-model-selector-effort-option");
        lbl.setAttribute("data-effort", lvl);
        lbl.className = "truncate";
        lbl.textContent = THINKING_LEVEL_LABELS[lvl];
        item.appendChild(lbl);

        if (isChecked) {
          const checkWrap = document.createElement("span");
          checkWrap.setAttribute("data-testid", "agy-menu-item-check");
          checkWrap.setAttribute("aria-hidden", "true");
          checkWrap.className = "ml-auto flex shrink-0 pl-1 items-center justify-center";
          checkWrap.innerHTML = CHECK_ICON_SVG;
          item.appendChild(checkWrap);
        }

        const selectLevel = async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const rootPop = activeKaliFlyout?.popEl || popEl;
          // Update the cached level first so the trigger label and checkmark are right
          // the moment the flyout closes, before the save round trip finishes.
          try {
            cachedPersonaState = { ...(cachedPersonaState || {}), activeVariantId: targetId, thinkingLevel: lvl };
          } catch {}
          closeAllModelFlyouts();
          suppressNativePersonaClearUntil = Date.now() + 1200;
          setTriggerOrchPinned(isOrchestratorSubmenu);
          if (typeof setPinnedOrchestratorVariant === "function") {
            setPinnedOrchestratorVariant(getActiveConversationId(), targetId, lvl);
          }
          if (isOrchestratorSubmenu) {
            clickOrchestratorSelectFallback(rootPop);
          } else {
            clickNonOrchestratorSelectFallback(rootPop);
          }
          await savePersonaConfigPatch({ activeVariantId: targetId, thinkingLevel: lvl }).catch(() => {});
          syncComposerModelTriggerLabel();
          if (rootPop && rootPop.isConnected) {
            try {
              rootPop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            } catch {}
          }
        };

        item.addEventListener("pointerdown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
        item.addEventListener("mousedown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
        item.addEventListener("click", selectLevel);
        item.addEventListener("keydown", (ev) => {
          const idx = items.indexOf(item);
          if (ev.key === "ArrowDown") {
            ev.preventDefault();
            ev.stopPropagation();
            items[(idx + 1) % items.length]?.focus?.();
          } else if (ev.key === "ArrowUp") {
            ev.preventDefault();
            ev.stopPropagation();
            items[(idx - 1 + items.length) % items.length]?.focus?.();
          } else if (ev.key === "ArrowLeft" || ev.key === "Escape") {
            ev.preventDefault();
            ev.stopPropagation();
            closeActiveEffortFlyout();
            rowEl.focus?.();
          } else if (ev.key === "Enter" || ev.key === " ") {
            void selectLevel(ev);
          }
        });
        items.push(item);
        flyEl.appendChild(item);
      }

      flyEl.addEventListener("pointerdown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
      flyEl.addEventListener("mousedown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
      flyEl.addEventListener("pointerenter", () => {
        clearEffortFlyoutCloseTimer();
        if (activeKaliFlyout && activeKaliFlyout.el === popEl) clearKaliFlyoutCloseTimer();
      });
      flyEl.addEventListener("mouseenter", () => {
        clearEffortFlyoutCloseTimer();
        if (activeKaliFlyout && activeKaliFlyout.el === popEl) clearKaliFlyoutCloseTimer();
      });
      flyEl.addEventListener("pointerleave", () => {
        scheduleCloseEffortFlyout();
        if (activeKaliFlyout && activeKaliFlyout.el === popEl) scheduleCloseKaliFlyout();
      });
      flyEl.addEventListener("mouseleave", () => {
        scheduleCloseEffortFlyout();
        if (activeKaliFlyout && activeKaliFlyout.el === popEl) scheduleCloseKaliFlyout();
      });

      const onDocKey = (ev) => {
        if (ev.key === "Escape") {
          closeActiveEffortFlyout();
        }
      };
      document.addEventListener("keydown", onDocKey, true);
      const removeLeaveGuards = attachFlyoutLeaveGuards(popEl);

      flyEl.setAttribute("data-starting-style", "");
      if (activeKaliFlyout && activeKaliFlyout.el === popEl) {
        flyEl.style.zIndex = "6010";
      }
      document.body.appendChild(flyEl);
      positionEffortFlyout(flyEl, rowEl, popEl);
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (flyEl.isConnected) flyEl.removeAttribute("data-starting-style");
          });
        });
      } else {
        flyEl.removeAttribute("data-starting-style");
      }
      rowEl.setAttribute("aria-expanded", "true");
      activeEffortFlyout = { el: flyEl, row: rowEl, popEl, timer: null, onDocKey, removeLeaveGuards };

      if (focusFirst && items[0]) {
        items[0].focus?.();
      }
    };

    const buildOptionRow = (targetId, displayLabel, isActive, logoSvg, isOrchestratorSubmenu, popEl, inlineBaseLabel = "", suppressEffortFlyout = false, extraPatch = null, rowMeta = null) => {
      const levels = getAvailableThinkingLevels(cachedPersonaState, targetId);
      const hasEffort = levels.length > 0 && !suppressEffortFlyout;
      const hideNewBadge = Boolean(rowMeta?.hideNewBadge) || targetId.startsWith("raw@opencode:") || targetId.startsWith("raw@freebuff:");
      const row = document.createElement("div");
      row.setAttribute("role", "menuitem");
      row.setAttribute("tabindex", "-1");
      row.setAttribute("data-agy-persona-option", "1");
      row.setAttribute("data-testid", "agy-model-selector-item");
      row.setAttribute("data-model-label", displayLabel);
      row.setAttribute("data-agy-target-id", targetId);
      row.setAttribute("aria-selected", isActive ? "true" : "false");
      if (hasEffort) {
        row.setAttribute("aria-haspopup", "menu");
        row.setAttribute("aria-expanded", "false");
      }
      row.className =
        `agy-overlay-item group w-full pr-2 pl-1.5 text-left text-compact cursor-pointer outline-none no-focus-ring transition-colors select-none flex items-center rounded-md py-1 gap-1.5 text-secondary-foreground hover:bg-secondary hover:text-foreground focus:bg-secondary focus:text-foreground` +
        (isActive ? " bg-secondary text-foreground" : "");

      const iconWrap = document.createElement("span");
      iconWrap.setAttribute("data-icon", "");
      iconWrap.setAttribute("aria-hidden", "true");
      iconWrap.className = "flex shrink-0 items-center justify-center";
      iconWrap.style.cssText = "width:14px;height:14px;";
      iconWrap.innerHTML = uniqueLogoSvg(logoSvg);
      row.appendChild(iconWrap);

      const labelSpan = document.createElement("span");
      labelSpan.className = isOrchestratorSubmenu
        ? "min-w-0 truncate text-left"
        : "min-w-0 truncate text-sm text-left";
      labelSpan.textContent = displayLabel;
      row.appendChild(labelSpan);

      if (hasEffort || inlineBaseLabel) {
        const currentLevel = hasEffort ? getActiveThinkingLevel(cachedPersonaState, targetId) : "";
        const effortPart = currentLevel && THINKING_LEVEL_LABELS[currentLevel] ? THINKING_LEVEL_LABELS[currentLevel] : "";
        const combined = [inlineBaseLabel, effortPart].filter(Boolean).join(" ");
        if (combined) {
          const effortLbl = document.createElement("span");
          effortLbl.setAttribute("data-agy-effort-inline-label", "1");
          effortLbl.className = isOrchestratorSubmenu
            ? "shrink-0 opacity-70"
            : "shrink-0 opacity-70 text-sm";
          effortLbl.textContent = combined;
          row.appendChild(effortLbl);
        }
      }

      if (!isOrchestratorSubmenu && !hideNewBadge) {
        const newBadge = document.createElement("div");
        newBadge.setAttribute("data-agy-new-badge", "1");
        newBadge.className = "bg-secondary opacity-70 flex shrink-0 items-center gap-1 rounded-full px-1.5 text-sm whitespace-nowrap";
        const isMinimaxRow = targetId.startsWith("raw@minimax:");
        const tipText = isMinimaxRow
          ? `${displayLabel} via MiniMax`
          : `${displayLabel} persona`;
        newBadge.setAttribute("title", tipText);
        const newBadgeText = document.createElement("span");
        newBadgeText.textContent = "New";
        const newBadgeInfo = document.createElement("span");
        newBadgeInfo.className = "inline-flex h-3 w-3 flex-none items-center justify-center";
        newBadgeInfo.setAttribute("aria-hidden", "true");
        newBadgeInfo.innerHTML = NEW_BADGE_INFO_SVG;
        newBadge.appendChild(newBadgeText);
        newBadge.appendChild(newBadgeInfo);
        row.appendChild(newBadge);
      }

      if (isActive || hasEffort || suppressEffortFlyout) {
        const trailingWrap = document.createElement("span");
        trailingWrap.className = "ml-auto flex shrink-0 items-center gap-1.5";
        if (isActive) {
          const checkWrap = document.createElement("span");
          checkWrap.setAttribute("data-testid", "agy-menu-item-check");
          checkWrap.setAttribute("aria-hidden", "true");
          checkWrap.className = "flex shrink-0 items-center justify-center";
          checkWrap.style.cssText = "width:14px;height:14px;";
          checkWrap.innerHTML = CHECK_ICON_SVG;
          trailingWrap.appendChild(checkWrap);
        }
        if (hasEffort || suppressEffortFlyout) {
          const chevWrap = document.createElement("span");
          chevWrap.setAttribute("aria-hidden", "true");
          chevWrap.setAttribute("data-agy-effort-chevron", "1");
          chevWrap.className = "agy-effort-row-chevron flex shrink-0 items-center justify-center pl-1 opacity-50";
          chevWrap.style.cssText = "width:14px;height:14px;";
          chevWrap.innerHTML = RIGHT_CHEVRON_SVG;
          trailingWrap.appendChild(chevWrap);
        }
        row.appendChild(trailingWrap);
      }

      if (hasEffort) {
        row.addEventListener("pointerenter", () => openEffortFlyout(row, targetId, isActive, isOrchestratorSubmenu, popEl, false));
        row.addEventListener("mouseenter", () => openEffortFlyout(row, targetId, isActive, isOrchestratorSubmenu, popEl, false));
        row.addEventListener("pointerleave", () => scheduleCloseEffortFlyout());
        row.addEventListener("mouseleave", () => scheduleCloseEffortFlyout());
        row.addEventListener("focus", () => openEffortFlyout(row, targetId, isActive, isOrchestratorSubmenu, popEl, false));
      }

      const activateRow = async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const rootPop = activeKaliFlyout?.popEl || popEl;
        closeAllModelFlyouts();
        suppressNativePersonaClearUntil = Date.now() + 1200;
        setTriggerOrchPinned(isOrchestratorSubmenu);
        const patch = extraPatch && typeof extraPatch === "object"
          ? { ...extraPatch, activeVariantId: targetId }
          : { activeVariantId: targetId };
        if (typeof setPinnedOrchestratorVariant === "function") {
          setPinnedOrchestratorVariant(getActiveConversationId(), targetId, patch.thinkingLevel || "");
        }
        if (cachedPersonaState && typeof cachedPersonaState === "object") {
          personaMutationSeq += 1;
          personaStateFetchGen += 1;
          const nextBaseModels =
            patch.personaBaseModels && typeof patch.personaBaseModels === "object"
              ? { ...(cachedPersonaState.personaBaseModels || {}), ...patch.personaBaseModels }
              : cachedPersonaState.personaBaseModels;
          const optConvId = getActiveConversationId();
          const optThinking = patch.thinkingLevel || cachedPersonaState?.thinkingLevel || "";
          recordLocalModelSwitch(optConvId, targetId, optThinking);
          cachedPersonaState = {
            ...cachedPersonaState,
            ...patch,
            conversationId: optConvId,
            ...(nextBaseModels ? { personaBaseModels: nextBaseModels } : {}),
            activeVariantId: targetId,
          };
          lastActiveConversationId = optConvId;
          setCachedPersonaStateForConv(optConvId, cachedPersonaState);
          syncComposerModelTriggerLabel({ generation: ++composerTriggerWriteGen });
          enhanceOpenModelDropdown(true);
        }
        suppressNativePersonaClearUntil = Date.now() + 1200;
        if (isOrchestratorSubmenu) {
          clickOrchestratorSelectFallback(rootPop);
        } else {
          clickNonOrchestratorSelectFallback(rootPop);
        }
        await savePersonaConfigPatch(patch).catch(() => {});
        syncComposerModelTriggerLabel();
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => syncComposerModelTriggerLabel());
        }
        if (rootPop && rootPop.isConnected) {
          try {
            rootPop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          } catch {}
        }
      };

      row.addEventListener("pointerdown", (ev) => {
        if (
          popEl?.hasAttribute?.("data-agy-effort-flyout") ||
          popEl?.hasAttribute?.("data-agy-provider-flyout") ||
          popEl?.hasAttribute?.("data-agy-kali-flyout") ||
          popEl?.hasAttribute?.("data-agy-kali-base-flyout")
        ) {
          ev.stopPropagation();
          ev.preventDefault();
        }
      });
      row.addEventListener("mousedown", (ev) => {
        if (
          popEl?.hasAttribute?.("data-agy-effort-flyout") ||
          popEl?.hasAttribute?.("data-agy-provider-flyout") ||
          popEl?.hasAttribute?.("data-agy-kali-flyout") ||
          popEl?.hasAttribute?.("data-agy-kali-base-flyout")
        ) {
          ev.stopPropagation();
          ev.preventDefault();
        }
      });
      row.addEventListener("click", activateRow);
      row.addEventListener("keydown", (ev) => {
        if (hasEffort && ev.key === "ArrowRight") {
          ev.preventDefault();
          ev.stopPropagation();
          openEffortFlyout(row, targetId, isActive, isOrchestratorSubmenu, popEl, true);
          return;
        }
        if (ev.key === "Enter" || ev.key === " ") {
          void activateRow(ev);
        }
      });
      return row;
    };

    const activeVariantGlobal = cachedPersonaState.activeVariantId || "";
    for (const pop of popovers) {
      if (pop.closest?.(`#${MENU_ID}, #${APPEARANCE_PANEL_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}`)) continue;
      // Never inject model rows into the View usage / quota panel popup.
      if (pop.querySelector('[data-testid="model-quota-panel"], [data-testid="models-quota-section"]')) continue;

      const scrollContainer = pop.querySelector('[data-testid="model-selector-scroll-container"]');
      const hasOrchPickerRows = Boolean(
        pop.querySelector('[data-testid="orchestrator-picker-default"]') ||
          pop.querySelector('[data-testid="orchestrator-picker-row"]')
      );
      const isOrchestratorSubmenu =
        !scrollContainer &&
        !pop.querySelector('[data-testid="model-selector-effort-header"]') &&
        hasOrchPickerRows;
      if (!scrollContainer && !isOrchestratorSubmenu) continue;

      const targetContainer = scrollContainer || pop;
      const triggerBtnEl = document.querySelector?.('button[data-testid="model-selector-trigger"]');
      const triggerAttrLabel = (triggerBtnEl?.getAttribute?.("data-model-label") || "").trim();
      const triggerText = (triggerBtnEl?.textContent || "").trim();
      const orchRowEl = pop.querySelector?.('[data-testid="model-selector-orchestrator"]');
      const isOrchestratorSelected =
        /^orchestrator\b/i.test(triggerAttrLabel) ||
        /^orchestrator\b/i.test(triggerText) ||
        Boolean(triggerBtnEl?.dataset?.agyOrchPinned === "1") ||
        Boolean(
          orchRowEl &&
            (orchRowEl.getAttribute?.("aria-selected") === "true" ||
              orchRowEl.getAttribute?.("data-selected") === "true" ||
              orchRowEl.querySelector?.('[data-testid="menu-item-check"]') ||
              orchRowEl.querySelector?.(":scope > span.ml-auto"))
        );

      const shouldShowPersonaActiveOnContainer = Boolean(
        activeVariantGlobal && (isOrchestratorSubmenu || !isOrchestratorSelected)
      );
      if (shouldShowPersonaActiveOnContainer) {
        targetContainer.setAttribute("data-agy-persona-active", "1");
        pop.setAttribute("data-agy-persona-active", "1");
      } else {
        targetContainer.removeAttribute("data-agy-persona-active");
        pop.removeAttribute("data-agy-persona-active");
      }

      const existingList = pop.querySelector('[data-agy-persona-list="1"]');
      if (existingList) {
        if (!forceRefresh) continue;
        existingList.remove();
      }

      // Bind native option click handler only on real native model rows (not View usage or Orchestrator submenu trigger).
      const nativeSelector =
        '[data-testid="model-selector-item"], [data-testid="orchestrator-picker-default"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';
      for (const opt of targetContainer.querySelectorAll(nativeSelector)) {
        if (opt.dataset?.agyPersonaBound === "1") continue;
        if (opt.getAttribute("data-agy-persona-option") === "1") continue;
        if (opt.closest?.('[data-agy-persona-list="1"]')) continue;
        if (opt.closest?.('[data-testid="model-selector-view-usage"]')) continue;
        if (opt.getAttribute("data-testid") === "model-selector-orchestrator") continue;
        opt.dataset.agyPersonaBound = "1";
        opt.addEventListener("click", (ev) => {
          if (!ev.isTrusted || Date.now() <= suppressNativePersonaClearUntil) return;
          if (typeof clearPinnedOrchestratorVariant === "function") {
            clearPinnedOrchestratorVariant(getActiveConversationId());
          }
          if (cachedPersonaState?.activeVariantId) {
            void savePersonaConfigPatch({ activeVariantId: "" });
          }
        });
      }

      const listEl = document.createElement("div");
      listEl.setAttribute("data-agy-persona-list", "1");
      listEl.className = "flex flex-col gap-px";

      const activeVariant = cachedPersonaState.activeVariantId || "";
      const highlightPersonaRows = isOrchestratorSubmenu || !isOrchestratorSelected;

      const sortModelsForProvider = (providerId, models) => {
        if (providerId === "opencode") {
          return [...models].sort((a, b) => {
            const ar = Number.isFinite(Number(a?.rankScore)) ? Number(a.rankScore) : -1;
            const br = Number.isFinite(Number(b?.rankScore)) ? Number(b.rankScore) : -1;
            if (br !== ar) return br - ar;
            return String(a?.label || a?.name || a?.id || "").localeCompare(
              String(b?.label || b?.name || b?.id || "")
            );
          });
        }
        const orderMap = {
          minimax: ["minimax-m4", "minimax-m3.1-flash", "minimax-m3", "deepseek-flash", "minimax-m2.7", "minimax-m2.5"],
          claude: ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5"],
          chatgpt: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"],
          aistudio: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"],
          geminiweb: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash-thinking", "gemini-2.0-flash"],
        };
        const order = orderMap[providerId] || [];
        return [...models].sort((a, b) => {
          const aid = String(a?.id || "").toLowerCase();
          const bid = String(b?.id || "").toLowerCase();
          const ai = order.indexOf(aid);
          const bi = order.indexOf(bid);
          if (ai >= 0 && bi >= 0) return ai - bi;
          if (ai >= 0) return -1;
          if (bi >= 0) return 1;
          return String(a?.label || a?.name || aid).localeCompare(String(b?.label || b?.name || bid));
        });
      };

      const formatProviderModelLabel = (providerId, m) => {
        const explicit = String(m?.displayName || m?.label || m?.name || "").trim();
        const rawId = String(m?.id || m?.key || "").trim();
        if (explicit && explicit !== rawId) return explicit;
        return humanizeModelId(providerId, rawId || explicit);
      };

      const openProviderFamilyFlyout = (anchorEl, providerId, title, models, logoSvg, popEl) => {
        if (!popEl?.isConnected || !anchorEl?.isConnected || (typeof hasOpenModelSelector === "function" && !hasOpenModelSelector())) {
          closeAllModelFlyouts();
          return;
        }
        if (activeKaliFlyout?.row === anchorEl && activeKaliFlyout.el?.isConnected) {
          clearKaliFlyoutCloseTimer();
          positionEffortFlyout(activeKaliFlyout.el, anchorEl, popEl);
          return;
        }
        closeAllModelFlyouts();
        if (!popEl || !popEl.isConnected) return;
        const modelList = Array.isArray(models) ? models : [];
        const entry = typeof cachedProvidersState !== "undefined" ? cachedProvidersState?.[providerId] : null;
        const accounts = Array.isArray(entry?.accounts) ? entry.accounts : [];
        const isConnected = Boolean(accounts.some((a) => a && a.inPool !== false) || entry?.connected);
        if (modelList.length === 0 && !isConnected) return;
        const labelMap =
          typeof buildProviderModelLabelMap === "function"
            ? buildProviderModelLabelMap(providerId, modelList)
            : new Map();
        const flyEl = document.createElement("div");
        flyEl.setAttribute("role", "menu");
        flyEl.setAttribute("aria-label", `${title || providerId} models`);
        flyEl.setAttribute("data-agy-provider-flyout", providerId);
        flyEl.className =
          "agy-overlay surface-glass bg-card text-foreground rounded-[10px] border border-border shadow-md outline-none no-focus-ring scrollbar-none flex flex-col overflow-y-auto p-1 gap-px agy-effort-flyout";
        flyEl.style.maxHeight = "360px";
        flyEl.style.zIndex = "6000";
        if (modelList.length === 0) {
          const emptyText =
            typeof describeEmptyProviderCatalog === "function"
              ? describeEmptyProviderCatalog(providerId, entry)
              : `Connected to ${title || providerId}, but no models were returned by the upstream catalog.`;
          const emptyRow = document.createElement("div");
          emptyRow.setAttribute("role", "presentation");
          emptyRow.setAttribute("data-agy-provider-empty", providerId);
          emptyRow.className = "px-2 py-1.5 text-xs text-muted-foreground leading-snug select-text";
          emptyRow.style.maxWidth = providerId === "aistudio" ? "320px" : "260px";
          emptyRow.style.whiteSpace = "normal";
          emptyRow.style.wordBreak = "break-word";
          emptyRow.textContent = emptyText;
          emptyRow.title = emptyText;
          flyEl.appendChild(emptyRow);
          if (
            providerId === "aistudio" &&
            (entry?.catalogErrorCode === "insufficient_scopes" ||
              entry?.catalogErrorCode === "reauth_required" ||
              /insufficient authentication scopes|lacks the generative-language scope/i.test(
                String(entry?.catalogError || "")
              ))
          ) {
            const fixBtn = document.createElement("button");
            fixBtn.type = "button";
            fixBtn.setAttribute("data-agy-aistudio-signin", "1");
            fixBtn.className = "mt-1 mx-2 mb-1 px-2 py-1 text-xs rounded border border-border bg-secondary text-foreground hover:opacity-90 text-left cursor-pointer";
            fixBtn.textContent = "Sign in with Google";
            fixBtn.addEventListener("click", (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              if (typeof closeAllPopovers === "function") closeAllPopovers();
              if (typeof openAddAccountModal === "function") openAddAccountModal("aistudio");
            });
            flyEl.appendChild(fixBtn);
          }
        }
        for (const m of modelList) {
          const mid = String(m?.id || m?.key || "").trim();
          if (!mid) continue;
          const displayLabel = labelMap.get(mid) || formatProviderModelLabel(providerId, m);
          const targetId = `raw@${providerId}:${mid}`;
          const isActive = highlightPersonaRows && activeVariant === targetId;
          const optRow = buildOptionRow(
            targetId,
            displayLabel,
            isActive,
            pickModelLogoSvg(providerId, `${m?.displayName || m?.label || m?.name || ""} ${mid}`, logoSvg),
            isOrchestratorSubmenu,
            flyEl,
            "",
            false,
            null,
            { hideNewBadge: providerId === "opencode" || providerId === "aistudio" || providerId === "geminiweb" || providerId === "freebuff" || providerId === "chatgpt" || providerId === "claude" || providerId === "minimax" }
          );
          flyEl.appendChild(optRow);
        }
        const onDocKey = (ev) => {
          if (ev.key === "Escape") closeAllModelFlyouts();
        };
        document.addEventListener("keydown", onDocKey, true);
        const removeLeaveGuards = attachFlyoutLeaveGuards(popEl);

        flyEl.setAttribute("data-starting-style", "");
        document.body.appendChild(flyEl);
        positionEffortFlyout(flyEl, anchorEl, popEl);
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (flyEl.isConnected) flyEl.removeAttribute("data-starting-style");
            });
          });
        } else {
          flyEl.removeAttribute("data-starting-style");
        }
        anchorEl.setAttribute("aria-expanded", "true");
        activeKaliFlyout = { el: flyEl, row: anchorEl, popEl, timer: null, onDocKey, removeLeaveGuards };
        flyEl.addEventListener("pointerdown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
        flyEl.addEventListener("mousedown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
        flyEl.addEventListener("pointerenter", (ev) => {
          clearKaliFlyoutCloseTimer();
          if (ev.target === flyEl) clearEffortFlyoutCloseTimer();
        });
        flyEl.addEventListener("mouseenter", (ev) => {
          clearKaliFlyoutCloseTimer();
          if (ev.target === flyEl) clearEffortFlyoutCloseTimer();
        });
        flyEl.addEventListener("mouseleave", () => scheduleCloseKaliFlyout());
      };

      const buildProviderFamilyRow = (providerId, title, models, logoSvg) => {
        const hasModels = Array.isArray(models) && models.length > 0;
        const toggleInfo = typeof getProviderToggleInfo === "function"
          ? getProviderToggleInfo(providerId)
          : { toggleable: false, allModels: [], enabledSet: new Set() };
        const enabledModels = toggleInfo.toggleable
          ? models.filter((m) => toggleInfo.enabledSet.has(String(m?.id || m?.key || "").trim().toLowerCase()))
          : models;
        const hasEnabledModels = enabledModels.length > 0;
        const prefix = `raw@${providerId}:`;
        const isFamilyActive = hasModels && highlightPersonaRows && activeVariant.startsWith(prefix);
        const activeModelId = isFamilyActive ? activeVariant.slice(prefix.length) : "";
        const activeModel = activeModelId
          ? models.find((m) => String(m?.id || m?.key || "").toLowerCase() === activeModelId.toLowerCase())
          : null;
        const fallbackModel = hasEnabledModels ? enabledModels[0] : (hasModels ? models[0] : null);
        const clickTargetId = activeModel
          ? `raw@${providerId}:${activeModel.id || activeModel.key}`
          : fallbackModel
            ? `raw@${providerId}:${fallbackModel.id || fallbackModel.key}`
            : "";

        const row = document.createElement("button");
        row.type = "button";
        row.setAttribute("role", "menuitem");
        row.setAttribute("data-testid", "model-selector-item");
        row.setAttribute("data-agy-persona-option", "1");
        row.setAttribute("data-agy-provider-family", providerId);
        row.setAttribute("aria-selected", isFamilyActive ? "true" : "false");
        row.setAttribute("aria-haspopup", "menu");
        row.setAttribute("aria-expanded", "false");
        row.className =
          "agy-overlay-item group w-full pr-2 pl-1.5 text-left text-compact cursor-pointer outline-none no-focus-ring transition-colors select-none flex items-center justify-between rounded-md py-1 gap-1.5 text-secondary-foreground hover:bg-secondary hover:text-foreground focus:bg-secondary focus:text-foreground" +
          (isFamilyActive ? " bg-secondary text-foreground" : "");

        const left = document.createElement("span");
        left.className = "flex min-w-0 items-center gap-1.5";
        const iconWrap = document.createElement("span");
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.className = "flex h-3.5 w-3.5 shrink-0 items-center justify-center";
        const activeModelLogoSvg =
          isFamilyActive && activeModel
            ? pickModelLogoSvg(
                providerId,
                `${activeModel.displayName || activeModel.label || activeModel.name || ""} ${activeModel.id || activeModel.key || ""}`,
                logoSvg
              )
            : logoSvg;
        iconWrap.innerHTML = uniqueLogoSvg(activeModelLogoSvg);
        const lbl = document.createElement("span");
        lbl.className = "truncate text-sm";
        lbl.textContent = title;
        left.appendChild(iconWrap);
        left.appendChild(lbl);
        if (isFamilyActive && activeModel) {
          const familyLabelMap =
            typeof buildProviderModelLabelMap === "function"
              ? buildProviderModelLabelMap(providerId, models)
              : new Map();
          const activeKey = String(activeModel.id || activeModel.key || "").trim();
          const subLbl = document.createElement("span");
          subLbl.className = "truncate text-sm opacity-70";
          subLbl.textContent = familyLabelMap.get(activeKey) || formatProviderModelLabel(providerId, activeModel);
          const famLevel = getActiveThinkingLevel(cachedPersonaState, activeVariant);
          const famEffort = famLevel && THINKING_LEVEL_LABELS[famLevel] ? THINKING_LEVEL_LABELS[famLevel] : "";
          if (famEffort) {
            const famEffortEl = document.createElement("span");
            famEffortEl.setAttribute("data-agy-effort-inline-label", "1");
            famEffortEl.textContent = ` ${famEffort}`;
            subLbl.appendChild(famEffortEl);
          }
          left.appendChild(subLbl);
        }
        row.appendChild(left);

        const right = document.createElement("span");
        right.className = "ml-auto flex shrink-0 items-center gap-1.5";
        if (isFamilyActive) {
          const checkWrap = document.createElement("span");
          checkWrap.setAttribute("data-testid", "agy-menu-item-check");
          checkWrap.setAttribute("aria-hidden", "true");
          checkWrap.className = "flex shrink-0 items-center justify-center";
          checkWrap.style.cssText = "width:14px;height:14px;";
          checkWrap.innerHTML = CHECK_ICON_SVG;
          right.appendChild(checkWrap);
        }
        const chevWrap = document.createElement("span");
        chevWrap.setAttribute("aria-hidden", "true");
        chevWrap.className = "flex shrink-0 items-center justify-center pl-1 opacity-50";
        chevWrap.style.cssText = "width:14px;height:14px;";
        chevWrap.innerHTML = RIGHT_CHEVRON_SVG;
        right.appendChild(chevWrap);
        row.appendChild(right);

        row.addEventListener("mouseenter", () => {
          clearKaliFlyoutCloseTimer();
          openProviderFamilyFlyout(row, providerId, title, models, logoSvg, pop);
        });
        row.addEventListener("mouseleave", () => scheduleCloseKaliFlyout());
        row.addEventListener("focus", () => openProviderFamilyFlyout(row, providerId, title, models, logoSvg, pop));
        row.addEventListener("keydown", (ev) => {
          if (ev.key === "ArrowRight") {
            ev.preventDefault();
            openProviderFamilyFlyout(row, providerId, title, models, logoSvg, pop);
          }
        });
        row.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!hasModels) {
            openProviderFamilyFlyout(row, providerId, title, models, logoSvg, pop);
            return;
          }
          if (toggleInfo.toggleable && !hasEnabledModels) {
            openProviderFamilyFlyout(row, providerId, title, models, logoSvg, pop);
            return;
          }
          closeAllModelFlyouts();
          suppressNativePersonaClearUntil = Date.now() + 1200;
          setTriggerOrchPinned(isOrchestratorSubmenu);
          if (isOrchestratorSubmenu) {
            clickOrchestratorSelectFallback(pop);
          } else {
            clickNonOrchestratorSelectFallback(pop);
          }
          const lvl = getActiveThinkingLevel(cachedPersonaState, clickTargetId);
          await savePersonaConfigPatch({ activeVariantId: clickTargetId, thinkingLevel: lvl }).catch(() => {});
          syncComposerModelTriggerLabel();
          if (pop && pop.isConnected) {
            try {
              pop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            } catch {}
          }
        });
        return row;
      };

      if (catalog.length > 0) {
        const mmModels = sortModelsForProvider("minimax", catalog);
        listEl.appendChild(buildProviderFamilyRow("minimax", "MiniMax", mmModels, MINIMAX_LOGO_SVG));
      }

      const providerGroups = [
        ["claude", "Claude", CLAUDE_LOGO_SVG],
        ["chatgpt", "ChatGPT", OPENAI_LOGO_SVG],
        ["aistudio", "AI Studio", GEMINI_LOGO_SVG],
        ["geminiweb", "Gemini Web", GEMINI_LOGO_SVG],
        ["opencode", "OpenCode", OPENCODE_LOGO_SVG],
        ["freebuff", "Freebuff", FREEBUFF_LOGO_SVG],
      ];
      const safeToggleInfo = (pid) =>
        typeof getProviderToggleInfo === "function"
          ? getProviderToggleInfo(pid)
          : { toggleable: false, allModels: [], enabledSet: new Set() };
      for (const [pid, title, pLogo] of providerGroups) {
        const entry = typeof cachedProvidersState !== "undefined" ? cachedProvidersState?.[pid] : null;
        const accounts = Array.isArray(entry?.accounts) ? entry.accounts : [];
        const hasPooled = accounts.some((a) => a && a.inPool !== false);
        const isConnected = Boolean(hasPooled || entry?.connected);
        let pModels = [];
        if (pid === "opencode") {
          const toggleInfo = safeToggleInfo("opencode");
          pModels = sortModelsForProvider(pid, toggleInfo.allModels.length > 0 ? toggleInfo.allModels : getConnectedProviderModels(pid));
        } else if (pid === "freebuff" || pid === "chatgpt") {
          if (hasPooled || entry?.connected) {
            const toggleInfo = safeToggleInfo(pid);
            pModels = sortModelsForProvider(pid, toggleInfo.allModels.length > 0 ? toggleInfo.allModels : getConnectedProviderModels(pid));
          }
        } else {
          pModels = sortModelsForProvider(pid, getConnectedProviderModels(pid));
        }
        if (pModels.length === 0 && !isConnected) continue;
        listEl.appendChild(buildProviderFamilyRow(pid, title, pModels, pLogo));
      }

      const openKaliBaseModelFlyout = (anchorEl, persona, popEl) => {
        if (!popEl?.isConnected || !anchorEl?.isConnected || (typeof hasOpenModelSelector === "function" && !hasOpenModelSelector())) {
          closeAllModelFlyouts();
          return;
        }
        if (activeKaliFlyout?.row === anchorEl && activeKaliFlyout.el?.isConnected) {
          clearKaliFlyoutCloseTimer();
          positionEffortFlyout(activeKaliFlyout.el, anchorEl, popEl);
          return;
        }
        closeAllModelFlyouts();
        if (!popEl || !popEl.isConnected) return;
        const flyEl = document.createElement("div");
        flyEl.setAttribute("role", "menu");
        flyEl.setAttribute("aria-label", `${persona.name} base model`);
        flyEl.setAttribute("data-agy-kali-flyout", "1");
        flyEl.setAttribute("data-agy-kali-base-flyout", persona.id);
        flyEl.className =
          "agy-overlay surface-glass bg-card text-foreground rounded-[10px] border border-border shadow-md outline-none no-focus-ring scrollbar-none flex flex-col overflow-y-auto p-1 gap-px agy-effort-flyout";
        flyEl.style.maxHeight = "360px";
        flyEl.style.zIndex = "6000";
        const chosenBase = getPersonaChosenBase(cachedPersonaState, persona.id);
        const sortedMm = sortModelsForProvider("minimax", catalog);
        for (const m of sortedMm) {
          const baseVal = `minimax:${m.id}`;
          const targetId = `${persona.id}@${baseVal}`;
          const isBaseActive = highlightPersonaRows && (activeVariant === targetId || (activeVariant.startsWith(`${persona.id}@`) && chosenBase === baseVal));
          const bRow = buildOptionRow(targetId, m.label || humanizeModelId("minimax", m.id), isBaseActive, pickModelLogoSvg("minimax", m.id, MINIMAX_LOGO_SVG), isOrchestratorSubmenu, flyEl, "", false, { personaBaseModels: { [persona.id]: baseVal } });
          flyEl.appendChild(bRow);
        }
        const flyoutProviders = [
          ["claude", CLAUDE_LOGO_SVG],
          ["chatgpt", OPENAI_LOGO_SVG],
          ["aistudio", GEMINI_LOGO_SVG],
          ["geminiweb", GEMINI_LOGO_SVG],
          ["opencode", OPENCODE_LOGO_SVG],
          ["freebuff", FREEBUFF_LOGO_SVG],
        ];
        for (const [pid, pLogo] of flyoutProviders) {
          let pModels = sortModelsForProvider(pid, getConnectedProviderModels(pid));
          if (pModels.length === 0) continue;
          const flyLabelMap =
            typeof buildProviderModelLabelMap === "function"
              ? buildProviderModelLabelMap(pid, pModels)
              : new Map();
          const limit = pid === "opencode" || pid === "freebuff" ? 24 : pModels.length;
          for (const m of pModels.slice(0, limit)) {
            if (!m || !m.id) continue;
            const baseVal = `${pid}:${m.id}`;
            const targetId = `${persona.id}@${baseVal}`;
            const isBaseActive = highlightPersonaRows && (activeVariant === targetId || (activeVariant.startsWith(`${persona.id}@`) && chosenBase === baseVal));
            const bRow = buildOptionRow(
              targetId,
              flyLabelMap.get(String(m.id).trim()) || m.displayName || m.label || m.name || humanizeModelId(pid, m.id),
              isBaseActive,
              pickModelLogoSvg(pid, `${m.displayName || m.label || m.name || ""} ${m.id}`, pLogo),
              isOrchestratorSubmenu,
              flyEl,
              "",
              false,
              { personaBaseModels: { [persona.id]: baseVal } },
              { hideNewBadge: pid === "opencode" }
            );
            flyEl.appendChild(bRow);
          }
        }
        const onDocKey = (ev) => {
          if (ev.key === "Escape") closeAllModelFlyouts();
        };
        document.addEventListener("keydown", onDocKey, true);
        const removeLeaveGuards = attachFlyoutLeaveGuards(popEl);

        flyEl.setAttribute("data-starting-style", "");
        document.body.appendChild(flyEl);
        positionEffortFlyout(flyEl, anchorEl, popEl);
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (flyEl.isConnected) flyEl.removeAttribute("data-starting-style");
            });
          });
        } else {
          flyEl.removeAttribute("data-starting-style");
        }
        anchorEl.setAttribute("aria-expanded", "true");
        activeKaliFlyout = { el: flyEl, row: anchorEl, popEl, timer: null, onDocKey, removeLeaveGuards };
        flyEl.addEventListener("pointerdown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
        flyEl.addEventListener("mousedown", (ev) => { ev.stopPropagation(); ev.preventDefault(); });
        flyEl.addEventListener("pointerenter", (ev) => {
          clearKaliFlyoutCloseTimer();
          if (ev.target === flyEl) clearEffortFlyoutCloseTimer();
        });
        flyEl.addEventListener("mouseenter", (ev) => {
          clearKaliFlyoutCloseTimer();
          if (ev.target === flyEl) clearEffortFlyoutCloseTimer();
        });
        flyEl.addEventListener("mouseleave", () => scheduleCloseKaliFlyout());
      };

      const visiblePersonas = personas.filter((p) => !p?.pickerHidden);
      const pickerPersonas = visiblePersonas.length > 0 ? visiblePersonas : personas;
      let kaliInsertBefore = listEl.firstChild || null;
      for (const persona of pickerPersonas) {
        const chosenBase = getPersonaChosenBase(cachedPersonaState, persona.id);
        const targetId = `${persona.id}@${chosenBase}`;
        const isActive = highlightPersonaRows && activeVariant.startsWith(`${persona.id}@`);
        const baseLabel = getPersonaBaseLabel(cachedPersonaState, chosenBase);
        const personaLevel = getActiveThinkingLevel(cachedPersonaState, targetId);
        const personaEffortLabel = personaLevel && THINKING_LEVEL_LABELS[personaLevel] ? THINKING_LEVEL_LABELS[personaLevel] : "";
        const inlineBase = [baseLabel, personaEffortLabel].filter(Boolean).join(" ");
        const pRow = buildOptionRow(targetId, persona.name, isActive, KALI_LOGO_SVG, isOrchestratorSubmenu, pop, inlineBase, true);
        pRow.setAttribute("aria-haspopup", "menu");
        const pChev = pRow.querySelector?.('[data-agy-effort-chevron="1"]');
        if (pChev && typeof pChev.addEventListener === "function") {
          pChev.style.pointerEvents = "auto";
          pChev.style.cursor = "pointer";
          pChev.addEventListener("pointerdown", (ev) => {
            ev.stopPropagation();
            ev.preventDefault();
          });
          pChev.addEventListener("mousedown", (ev) => {
            ev.stopPropagation();
            ev.preventDefault();
          });
          pChev.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            clearKaliFlyoutCloseTimer();
            openKaliBaseModelFlyout(pRow, persona, pop);
          });
        }
        pRow.addEventListener("mouseenter", () => {
          clearKaliFlyoutCloseTimer();
          openKaliBaseModelFlyout(pRow, persona, pop);
        });
        pRow.addEventListener("mouseleave", () => scheduleCloseKaliFlyout());
        pRow.addEventListener("focus", () => openKaliBaseModelFlyout(pRow, persona, pop));
        pRow.addEventListener("keydown", (ev) => {
          if (ev.key === "ArrowRight") {
            ev.preventDefault();
            openKaliBaseModelFlyout(pRow, persona, pop);
          }
        });
        listEl.insertBefore(pRow, kaliInsertBefore);
      }

      const viewUsageEl = targetContainer.querySelector?.('[data-testid="model-selector-view-usage"]');
      if (viewUsageEl && viewUsageEl.parentNode === targetContainer) {
        targetContainer.insertBefore(listEl, viewUsageEl);
      } else {
        targetContainer.appendChild(listEl);
      }
    }
  }

  let lastMinimaxLimitsFetchAt = 0;
  let minimaxLimitsInFlight = false;
  let cachedChatGptUsage = null;
  let lastChatGptUsageFetchAt = 0;
  let chatGptUsageInFlight = false;

  async function refreshChatGptUsageIfStale(force = false) {
    const now = Date.now();
    if (chatGptUsageInFlight) return;
    if (!force && now - lastChatGptUsageFetchAt < 60_000) return;
    chatGptUsageInFlight = true;
    lastChatGptUsageFetchAt = now;
    try {
      const next = await personaApiFetch(force ? "/_agy/providers/chatgpt/usage?force=1" : "/_agy/providers/chatgpt/usage");
      if (next && typeof next === "object") {
        cachedChatGptUsage = next;
        enhanceOpenUsagePopup();
      }
    } catch {} finally {
      chatGptUsageInFlight = false;
    }
  }

  let lastFreebuffUsageFetchAt = 0;
  let freebuffUsageInFlight = false;
  async function refreshFreebuffUsageIfStale(force = false) {
    const now = Date.now();
    if (freebuffUsageInFlight) return;
    if (!force && now - lastFreebuffUsageFetchAt < 60_000) return;
    freebuffUsageInFlight = true;
    lastFreebuffUsageFetchAt = now;
    try {
      const next = await personaApiFetch(
        force ? "/_agy/providers/freebuff/usage" : "/_agy/providers/freebuff/usage",
        force ? { method: "POST", body: { force: true } } : undefined
      );
      if (next && typeof next === "object") {
        if (next.freebuff || next.claude || next.opencode || next.chatgpt) {
          cachedProvidersState = next;
        } else if (cachedProvidersState && next.usage) {
          cachedProvidersState = {
            ...cachedProvidersState,
            freebuff: { ...(cachedProvidersState.freebuff || {}), usage: next.usage },
          };
        }
        enhanceOpenUsagePopup();
        scheduleAccountUiRender();
      }
    } catch {} finally {
      freebuffUsageInFlight = false;
    }
  }

  function findUsagePopupContainer(panelEl) {
    if (!panelEl) return null;
    const direct =
      panelEl.closest?.('[data-radix-popper-content-wrapper], [data-base-ui-positioner], [data-floating-ui-portal] > div') ||
      null;
    if (direct) return direct;
    let cur = panelEl;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      let pos = cur.style?.position || "";
      if (!pos && typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
        try {
          pos = window.getComputedStyle(cur).position || "";
        } catch {}
      }
      if (pos === "fixed" || pos === "absolute") return cur;
      cur = cur.parentElement;
    }
    return panelEl;
  }

  function repositionUsagePopup(panelEl, triggerEl = null, _skipSettle = false) {
    if (!panelEl) return null;
    const margin = 12;
    const gap = 6;
    const vw = typeof window !== "undefined" ? window.innerWidth || 1280 : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight || 800 : 800;
    const maxAllowedH = Math.min(Math.round(vh * 0.88), 840, Math.max(220, vh - margin * 2));

    const setStyleProp = (styleObj, prop, value, important = false) => {
      if (!styleObj) return;
      if (typeof styleObj.setProperty === "function") {
        styleObj.setProperty(prop, value, important ? "important" : "");
      } else {
        const camel = prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        styleObj[camel] = value;
      }
    };

    const findFixedContainingBlock = (el) => {
      if (!el || typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
        return null;
      }
      let cur = el.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        let cs = null;
        try {
          cs = window.getComputedStyle(cur);
        } catch {}
        if (cs) {
          const transform = String(cs.transform || "none").trim();
          const filter = String(cs.filter || "none").trim();
          const perspective = String(cs.perspective || "none").trim();
          const contain = String(cs.contain || "none").trim();
          const hasTransform = Boolean(transform && transform !== "none");
          const hasFilter = Boolean(filter && filter !== "none");
          const hasPerspective = Boolean(perspective && perspective !== "none");
          const hasContain = /\b(paint|layout|strict|content)\b/i.test(contain);
          if (hasTransform || hasFilter || hasPerspective || hasContain) {
            return cur;
          }
        }
        cur = cur.parentElement;
      }
      return null;
    };

    const container = findUsagePopupContainer(panelEl) || panelEl;
    const needsSizingStyles = !container.dataset?.agyUsagePosSig;
    if (needsSizingStyles && panelEl.style) {
      setStyleProp(panelEl.style, "min-width", "0", true);
      setStyleProp(panelEl.style, "width", "max-content", true);
      setStyleProp(panelEl.style, "max-width", "calc(100vw - 24px)", true);
      setStyleProp(panelEl.style, "max-height", `${maxAllowedH}px`);
      setStyleProp(panelEl.style, "overflow-y", "auto");
      setStyleProp(panelEl.style, "overflow-x", "hidden", true);
    }
    if (needsSizingStyles && container && container !== panelEl) {
      let cur = panelEl.parentElement;
      let steps = 0;
      while (cur && cur !== document.body && cur !== document.documentElement && steps < 6) {
        if (cur.style) {
          setStyleProp(cur.style, "width", "max-content", true);
          setStyleProp(cur.style, "min-width", "0", true);
          setStyleProp(cur.style, "max-width", "calc(100vw - 24px)", true);
          setStyleProp(cur.style, "height", "auto", true);
          setStyleProp(cur.style, "max-height", `${maxAllowedH}px`, true);
          setStyleProp(cur.style, "--radix-popover-content-available-height", `${maxAllowedH}px`, true);
          setStyleProp(cur.style, "--radix-popper-available-height", `${maxAllowedH}px`, true);
        }
        if (cur === container) break;
        cur = cur.parentElement;
        steps += 1;
      }
    }
    const containerRect = container.getBoundingClientRect?.() || { left: margin, top: margin, width: 0, height: 0 };
    const panelRect = panelEl.getBoundingClientRect?.() || containerRect;

    let anchorEl = triggerEl;
    let usedFallbackTrigger = false;
    if (!anchorEl && panelEl.__agyUsageAnchor && panelEl.__agyUsageAnchor.isConnected !== false) {
      const cachedRect = panelEl.__agyUsageAnchor.getBoundingClientRect?.();
      if (cachedRect && (cachedRect.width > 0 || cachedRect.height > 0)) {
        anchorEl = panelEl.__agyUsageAnchor;
      }
    }
    if (!anchorEl && typeof document !== "undefined" && typeof document.querySelector === "function") {
      const viewUsageBtn =
        document.querySelector('[data-testid="model-selector-view-usage"]') ||
        document.querySelector('[data-testid*="view-usage" i], [aria-label*="view usage" i]');
      const vuRect = viewUsageBtn?.getBoundingClientRect?.();
      if (vuRect && (vuRect.width > 0 || vuRect.height > 0)) {
        anchorEl = viewUsageBtn;
      } else if (typeof document.querySelectorAll === "function") {
        // Fall back to visible "View Usage" menu row when data-testid is absent.
        const popovers = document.querySelectorAll(
          '[role="menu"], [role="listbox"], [data-slot="popover-content"], [data-radix-popper-content-wrapper], [data-base-ui-positioner], [data-floating-ui-portal], [role="dialog"], [data-testid="model-selector-scroll-container"]'
        );
        for (const pop of popovers) {
          if (pop === panelEl || pop === container || panelEl.contains?.(pop)) continue;
          const candidates = pop.querySelectorAll?.('button, [role="menuitem"], [role="option"], a, div, span') || [];
          for (const cand of candidates) {
            if (cand === panelEl || panelEl.contains?.(cand)) continue;
            if ((cand.children?.length || 0) > 4) continue;
            const txt = String(cand.textContent || "").trim();
            if (!/^view\s+usage$/i.test(txt)) continue;
            const r = cand.getBoundingClientRect?.();
            if (r && (r.width > 0 || r.height > 0)) {
              anchorEl = cand;
              break;
            }
          }
          if (anchorEl) break;
        }
      }
      if (!anchorEl) {
        anchorEl = document.querySelector('button[data-testid="model-selector-trigger"]');
        usedFallbackTrigger = Boolean(anchorEl);
      }
    }
    const anchorRect = anchorEl?.getBoundingClientRect?.() || null;
    const hasAnchor = Boolean(anchorRect && (anchorRect.width > 0 || anchorRect.height > 0));
    if (hasAnchor && anchorEl && !triggerEl && !usedFallbackTrigger) {
      panelEl.__agyUsageAnchor = anchorEl;
    }

    // Prefer rendered height so a scrollable panel scrollHeight does not push top up.
    const renderedH =
      Number(panelRect.height) || Number(panelEl.offsetHeight) || Number(containerRect.height) || 0;
    const popH = Math.min(maxAllowedH, renderedH > 0 ? renderedH : Number(panelEl.scrollHeight) || 280);
    const measuredW = Math.max(
      Number(panelEl.offsetWidth) || 0,
      Number(panelRect.width) || 0,
      Number(containerRect.width) || 0
    );
    const popW = Math.min(vw - margin * 2, measuredW || 380);

    let side = "bottom";
    let top = containerRect.top;
    let finalMaxH = maxAllowedH;
    let sideBaseLeft = null;

    // When anchored to the View Usage row inside the model picker, fly out beside
    // the menu aligned to that row instead of shooting high over the model list.
    const anchorText = String(anchorEl?.textContent || "").trim();
    const anchorTestId = String(anchorEl?.getAttribute?.("data-testid") || "");
    const anchorAriaLabel = String(anchorEl?.getAttribute?.("aria-label") || "");
    const isViewUsageMenuTrigger = Boolean(
      hasAnchor &&
        (anchorTestId === "model-selector-view-usage" ||
          /view[\s_-]*usage/i.test(anchorTestId) ||
          /view\s+usage/i.test(anchorAriaLabel) ||
          /^view\s+usage$/i.test(anchorText) ||
          anchorEl?.closest?.(
            '[role="menu"], [role="listbox"], [data-slot="popover-content"], [data-radix-popper-content-wrapper], [data-base-ui-positioner], [data-testid="model-selector-scroll-container"]'
          ))
    );
    if (isViewUsageMenuTrigger) {
      const menuEl =
        anchorEl?.closest?.(
          '[role="menu"], [role="listbox"], [data-slot="popover-content"], [data-radix-popper-content-wrapper], [data-base-ui-positioner], [role="dialog"]'
        ) || null;
      const menuRect = menuEl?.getBoundingClientRect?.() || anchorRect;
      const spaceRight = vw - menuRect.right - margin - gap;
      const spaceLeft = menuRect.left - margin - gap;
      side = spaceRight >= popW || spaceRight >= spaceLeft ? "right" : "left";
      sideBaseLeft = side === "right" ? menuRect.right + gap : Math.max(margin, menuRect.left - popW - gap);
      finalMaxH = Math.max(160, Math.min(maxAllowedH, vh - margin * 2));
      const effH = Math.min(popH, finalMaxH);
      if (anchorRect.top + effH <= vh - margin) {
        top = Math.max(margin, anchorRect.top);
      } else {
        top = Math.max(margin, Math.min(anchorRect.bottom - effH, vh - effH - margin));
      }
    }

    if (sideBaseLeft !== null) {
      // Already positioned beside the View Usage menu row.
    } else if (hasAnchor) {
      const spaceBelow = vh - anchorRect.bottom - margin - gap;
      const spaceAbove = anchorRect.top - margin - gap;
      if (spaceBelow < popH && spaceAbove > spaceBelow) {
        side = "top";
        finalMaxH = Math.max(160, Math.min(maxAllowedH, Math.floor(spaceAbove)));
        const effectiveH = Math.min(popH, finalMaxH);
        top = Math.max(margin, anchorRect.top - effectiveH - gap);
      } else {
        side = "bottom";
        if (spaceBelow >= popH) {
          top = Math.max(margin, Math.min(anchorRect.bottom + gap, vh - popH - margin));
        } else {
          const clampedH = Math.min(popH, vh - margin * 2);
          top = Math.max(margin, vh - clampedH - margin);
          finalMaxH = Math.max(160, Math.min(maxAllowedH, Math.floor(vh - top - margin)));
        }
      }
    } else {
      const clampedH = Math.min(popH, vh - margin * 2);
      top = Math.max(margin, Math.min(Number.isFinite(containerRect.top) ? containerRect.top : margin, vh - clampedH - margin));
      finalMaxH = Math.max(160, Math.min(maxAllowedH, Math.floor(vh - top - margin)));
    }

    const baseLeft = sideBaseLeft !== null
      ? sideBaseLeft
      : hasAnchor && Number.isFinite(anchorRect.left)
        ? anchorRect.left
        : Number.isFinite(containerRect.left) && containerRect.width > 0
          ? containerRect.left
          : margin;
    const maxLeft = Math.max(margin, vw - popW - margin);
    const left = Math.max(margin, Math.min(baseLeft, maxLeft));

    const effectiveH = Math.min(popH, finalMaxH);
    const maxTop = Math.max(margin, vh - effectiveH - margin);
    top = Math.max(margin, Math.min(top, maxTop));

    const cbEl = findFixedContainingBlock(container);
    const cbRect = cbEl?.getBoundingClientRect?.() || null;
    const offsetTop = cbRect && Number.isFinite(cbRect.top) ? cbRect.top : 0;
    const offsetLeft = cbRect && Number.isFinite(cbRect.left) ? cbRect.left : 0;
    const styleTop = Math.round(top - offsetTop);
    const styleLeft = Math.round(left - offsetLeft);
    const nextPosSig = `${side}:${styleLeft}:${styleTop}:${finalMaxH}`;
    if (
      container.dataset &&
      container.dataset.agyUsagePosSig === nextPosSig &&
      container.style?.position === "fixed" &&
      container.style?.transform === "none" &&
      container.style?.left === `${styleLeft}px` &&
      container.style?.top === `${styleTop}px`
    ) {
      return {
        side,
        top: Math.round(top),
        left: Math.round(left),
        styleTop,
        styleLeft,
        maxHeight: finalMaxH,
      };
    }

    if (panelEl.style) {
      setStyleProp(panelEl.style, "height", "auto", true);
      setStyleProp(panelEl.style, "max-height", `${finalMaxH}px`, true);
      setStyleProp(panelEl.style, "overflow-y", "auto");
    }
    if (container.style) {
      setStyleProp(container.style, "height", "auto", true);
      setStyleProp(container.style, "max-height", `${finalMaxH}px`, true);
      setStyleProp(container.style, "position", "fixed", true);
      setStyleProp(container.style, "transform", "none", true);
      setStyleProp(container.style, "margin-top", "0px", true);
      setStyleProp(container.style, "margin-bottom", "0px", true);
      setStyleProp(container.style, "bottom", "auto", true);
      setStyleProp(container.style, "right", "auto", true);
      setStyleProp(container.style, "top", `${styleTop}px`, true);
      setStyleProp(container.style, "left", `${styleLeft}px`, true);
    }
    if (container.dataset) {
      container.dataset.agyUsagePosSig = nextPosSig;
    }
    {
      let cur = panelEl;
      let steps = 0;
      while (cur && cur !== document.body && cur !== document.documentElement && steps < 6) {
        if (cur.dataset) {
          cur.dataset.side = side;
          cur.dataset.agyUsageSide = side;
        }
        if (typeof cur.setAttribute === "function") {
          cur.setAttribute("data-side", side);
        }
        if (cur === container) break;
        cur = cur.parentElement;
        steps += 1;
      }
    }

    if (!_skipSettle && typeof requestAnimationFrame === "function") {
      if (container.dataset) {
        const token = String((Number(container.dataset.agyUsageSettleToken) || 0) + 1);
        container.dataset.agyUsageSettleToken = token;
        requestAnimationFrame(() => {
          if (container.dataset?.agyUsageSettleToken !== token) return;
          if (panelEl.isConnected === false) return;
          repositionUsagePopup(panelEl, triggerEl, true);
          requestAnimationFrame(() => {
            if (container.dataset?.agyUsageSettleToken !== token) return;
            if (panelEl.isConnected === false) return;
            repositionUsagePopup(panelEl, triggerEl, true);
          });
        });
      } else {
        requestAnimationFrame(() => {
          if (panelEl.isConnected === false) return;
          repositionUsagePopup(panelEl, triggerEl, true);
          requestAnimationFrame(() => {
            if (panelEl.isConnected === false) return;
            repositionUsagePopup(panelEl, triggerEl, true);
          });
        });
      }
    }

    return {
      side,
      top: Math.round(top),
      left: Math.round(left),
      styleTop,
      styleLeft,
      maxHeight: finalMaxH,
    };
  }

  async function refreshMinimaxLimitsIfStale(force = false) {
    const now = Date.now();
    if (minimaxLimitsInFlight) return;
    if (!force && now - lastMinimaxLimitsFetchAt < 60_000) return;
    minimaxLimitsInFlight = true;
    lastMinimaxLimitsFetchAt = now;
    try {
      const next = await personaApiFetch("/_agy/persona/minimax/accounts/limits", { method: "POST" });
      if (next && typeof next === "object") {
        // Merge only account/quota fields so active thread persona state is never clobbered.
        if (cachedPersonaState && typeof cachedPersonaState === "object") {
          const nextAccounts = Array.isArray(next.accounts) ? next.accounts : cachedPersonaState.accounts;
          const nextActiveId = next.activeAccountId ?? cachedPersonaState.activeAccountId;
          const nextConnected = next.oauthConnected ?? cachedPersonaState.oauthConnected;
          const nextExpires = next.oauthExpiresAtMs ?? cachedPersonaState.oauthExpiresAtMs;
          cachedPersonaState = {
            ...cachedPersonaState,
            accounts: nextAccounts,
            activeAccountId: nextActiveId,
            oauthConnected: nextConnected,
            oauthExpiresAtMs: nextExpires,
          };
          // Keep cached per-thread snapshots in sync so thread switches never drop accounts.
          for (const entry of personaStateCacheByConv.values()) {
            if (entry && entry.state && typeof entry.state === "object") {
              entry.state = {
                ...entry.state,
                accounts: nextAccounts,
                activeAccountId: nextActiveId,
                oauthConnected: nextConnected,
                oauthExpiresAtMs: nextExpires,
              };
            }
          }
        } else {
          cachedPersonaState = next;
        }
        enhanceOpenUsagePopup();
      }
    } catch {} finally {
      minimaxLimitsInFlight = false;
    }
  }

  const SIDEBAR_USAGE_STORAGE_KEY = "agy-sidebar-usage-open";
  const SIDEBAR_USAGE_BTN_ID = "agy-sidebar-usage-toggle-btn";
  const SIDEBAR_USAGE_SECTION_ID = "agy-sidebar-usage-section";

  function isSidebarUsageOpen() {
    try {
      return localStorage.getItem(SIDEBAR_USAGE_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  let lastRightClusterSyncSig = "";

  function syncUsageRightClusterClearance(force = false) {
    if (typeof document === "undefined" || typeof window === "undefined") return false;
    let overlay = null;
    let oRect = null;
    try {
      const candidates = document.querySelectorAll(
        'div.absolute.right-0.top-0, [class*="absolute"][class*="right-0"][class*="top-0"]'
      );
      for (const el of candidates) {
        if (!el || el.closest?.('[role="dialog"], [role="menu"], [role="listbox"], #agy-account-menu')) continue;
        if (typeof el.querySelector === "function" && !el.querySelector("button")) continue;
        const r = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
        if (!r || r.width < 20 || r.width > 240 || r.height < 20 || r.height > 64) continue;
        overlay = el;
        oRect = r;
        break;
      }
    } catch {}

    let uncoveredCollision = false;
    let sig = "";
    if (overlay && oRect) {
      try {
        const headers = document.querySelectorAll(
          '[class*="container/titlebar"], [data-testid="pane-titlebar-toolbar"]'
        );
        for (const el of headers) {
          if (!el || el === overlay || el.contains?.(overlay) || overlay.contains?.(el)) continue;
          const hRect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          if (!hRect || hRect.width === 0 || hRect.height === 0 || hRect.height > 64) continue;
          const overlaps =
            hRect.top < oRect.bottom &&
            hRect.bottom > oRect.top &&
            hRect.right > oRect.left - 4;
          if (overlaps && el.getAttribute?.("data-agy-right-cluster-clear") !== "1") {
            const parentCleared = Boolean(el.closest?.('[data-agy-right-cluster-clear="1"]'));
            if (!parentCleared) {
              uncoveredCollision = true;
              break;
            }
          }
        }
      } catch {}
      const docW = document.documentElement?.style?.getPropertyValue?.("--agy-right-cluster-w") || "";
      sig = `${Math.round(oRect.left)}:${Math.round(oRect.width)}:${docW}:${uncoveredCollision ? 1 : 0}`;
    }

    const prevSig = lastRightClusterSyncSig;
    const prevBase = prevSig ? prevSig.slice(0, prevSig.lastIndexOf(":")) : "";
    const nextBase = sig ? sig.slice(0, sig.lastIndexOf(":")) : "";
    const resolvedOnly = !force && !uncoveredCollision && prevBase === nextBase && prevSig !== sig;
    if (resolvedOnly) {
      lastRightClusterSyncSig = sig;
      return false;
    }
    const needsSync = Boolean(force) || (sig !== prevSig && (uncoveredCollision || nextBase !== prevBase));
    if (!needsSync) return false;
    lastRightClusterSyncSig = sig;
    if (typeof Event === "function" && typeof window.dispatchEvent === "function") {
      try {
        window.dispatchEvent(new Event("resize"));
        return true;
      } catch {}
    }
    return false;
  }

  function setSidebarUsageOpen(next) {
    const open = Boolean(next);
    try {
      localStorage.setItem(SIDEBAR_USAGE_STORAGE_KEY, open ? "1" : "0");
    } catch {}
    const btn = document.getElementById(SIDEBAR_USAGE_BTN_ID);
    if (btn) btn.setAttribute("aria-pressed", open ? "true" : "false");
    const sec = document.getElementById(SIDEBAR_USAGE_SECTION_ID);
    if (sec) sec.setAttribute("data-open", open ? "true" : "false");
    if (open) {
      enhanceOpenUsagePopup();
      if (typeof refreshUsage === "function") {
        void Promise.resolve(refreshUsage(false))
          .then(() => enhanceOpenUsagePopup())
          .catch(() => {});
      }
    }
    syncUsageRightClusterClearance(true);
  }

  function ensureRightSidebarUsageUi() {
    if (typeof document === "undefined" || !document.body) return;
    const vw = typeof window !== "undefined" ? window.innerWidth || 1280 : 1280;
    const open = isSidebarUsageOpen();

    // 1. Header toggle button beside the top-right joint rotation / panel buttons.
    let btn = document.getElementById(SIDEBAR_USAGE_BTN_ID);
    if (!btn || !btn.isConnected) {
      const candidates = Array.from(document.querySelectorAll("button"));
      let anchorBtn = null;
      let fallbackBtn = null;
      for (const el of candidates) {
        if (el.id === SIDEBAR_USAGE_BTN_ID) continue;
        if (el.closest?.('[role="dialog"], [role="menu"], [role="listbox"], #agy-account-menu')) continue;
        const rect = el.getBoundingClientRect?.();
        if (!rect || rect.width === 0 || rect.height === 0) continue;
        if (rect.top > 84 || rect.right < vw - 280) continue;
        const meta = `${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""} ${el.getAttribute("data-testid") || ""}`;
        if (/blunt|joint|rotation/i.test(meta)) {
          anchorBtn = el;
          break;
        }
        if (/inspector|right.*panel|toggle.*panel|more options|overview/i.test(meta) && !fallbackBtn) {
          fallbackBtn = el;
        }
      }
      const targetBtn = anchorBtn || fallbackBtn;
      if (targetBtn && targetBtn.parentElement) {
        btn = document.createElement("button");
        btn.id = SIDEBAR_USAGE_BTN_ID;
        btn.type = "button";
        btn.setAttribute("data-agy-own", "1");
        btn.setAttribute("aria-label", "Toggle Usage");
        btn.setAttribute("aria-pressed", open ? "true" : "false");
        btn.title = "Toggle Usage";
        btn.innerHTML =
          '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M8 2a6 6 0 1 1-4.24 1.76"/>' +
          '<path d="M8 5v3.5l2.2 1.3"/>' +
          '</svg>';
        btn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          setSidebarUsageOpen(!isSidebarUsageOpen());
        });
        targetBtn.parentElement.setAttribute("data-agy-usage-cluster", "1");
        targetBtn.parentElement.insertBefore(btn, targetBtn);
        lastRightClusterSyncSig = "";
        // Re-measure right-cluster clearance so pane-titlebar-toolbar icons (including Hotbox)
        // never get overlapped after the Usage toggle widens the top-right cluster.
        if (typeof window !== "undefined" && typeof Event === "function" && typeof window.dispatchEvent === "function") {
          try {
            window.dispatchEvent(new Event("resize"));
          } catch {}
        }
      }
    } else {
      btn.setAttribute("aria-pressed", open ? "true" : "false");
      if (btn.parentElement && btn.parentElement.getAttribute?.("data-agy-usage-cluster") !== "1") {
        btn.parentElement.setAttribute("data-agy-usage-cluster", "1");
      }
      syncUsageRightClusterClearance(false);
    }

    // 2. Animated collapsible Usage section right below Overview in the right sidebar.
    let section = document.getElementById(SIDEBAR_USAGE_SECTION_ID);
    if (!section || !section.isConnected) {
      const headings = document.querySelectorAll("h1, h2, h3, h4, div, span, p, button");
      let overviewEl = null;
      for (const el of headings) {
        if (el.childElementCount > 0) continue;
        if (el.closest?.('[role="dialog"], [role="menu"], [role="listbox"], #agy-account-menu, [data-agy-own="1"]')) continue;
        const txt = (el.textContent || "").trim();
        if (txt !== "Overview") continue;
        const rect = el.getBoundingClientRect?.();
        if (!rect || rect.width === 0 || rect.left < vw * 0.55) continue;
        overviewEl = el;
        break;
      }
      if (overviewEl) {
        let block = overviewEl;
        while (block.parentElement && block.parentElement !== document.body) {
          const parent = block.parentElement;
          const sibText = parent.textContent || "";
          if (/Subagents|Background Tasks|Sessions|Artifacts|Goals/i.test(sibText)) {
            break;
          }
          block = parent;
        }
        if (block && block.parentElement) {
          section = document.createElement("div");
          section.id = SIDEBAR_USAGE_SECTION_ID;
          section.setAttribute("data-agy-own", "1");
          section.setAttribute("data-open", open ? "true" : "false");
          const collapse = document.createElement("div");
          collapse.className = "agy-sidebar-usage-collapse";
          const inner = document.createElement("div");
          inner.className = "agy-sidebar-usage-inner";
          const head = document.createElement("div");
          head.className = "agy-sidebar-usage-head";
          const title = document.createElement("span");
          title.className = "agy-sidebar-usage-title";
          title.textContent = "Usage";
          const refreshBtn = document.createElement("button");
          refreshBtn.type = "button";
          refreshBtn.className = "agy-sidebar-usage-refresh";
          refreshBtn.title = "Refresh usage";
          refreshBtn.setAttribute("aria-label", "Refresh usage");
          refreshBtn.innerHTML =
            '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5"/><path d="M13.5 2.5v3h-3"/></svg>';
          refreshBtn.addEventListener("click", () => {
            if (typeof refreshUsage === "function") {
              void Promise.resolve(refreshUsage(true))
                .then(() => enhanceOpenUsagePopup())
                .catch(() => {});
            } else {
              enhanceOpenUsagePopup();
            }
          });
          head.appendChild(title);
          head.appendChild(refreshBtn);
          const host = document.createElement("div");
          host.setAttribute("data-agy-usage-host", "right-sidebar");
          const loading = document.createElement("div");
          loading.className = "agy-menu-usage-loading";
          loading.textContent = "Loading usage...";
          host.appendChild(loading);
          inner.appendChild(head);
          inner.appendChild(host);
          collapse.appendChild(inner);
          section.appendChild(collapse);
          block.insertAdjacentElement("afterend", section);
          if (open) enhanceOpenUsagePopup();
        }
      }
    } else {
      section.setAttribute("data-open", open ? "true" : "false");
    }
  }

  function closeSidebarUsageModal() {
    const bd = document.getElementById(SIDEBAR_USAGE_MODAL_BACKDROP_ID);
    if (bd) bd.remove();
  }

  function isSidebarViewUsageButton(el) {
    if (!el || typeof el.closest !== "function") return false;
    if (
      el.closest(
        `#${MENU_ID}, #${SIDEBAR_USAGE_MODAL_BACKDROP_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}, #${MM_VIEW_ID}, #${APPEARANCE_PANEL_ID}, #${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}, [data-testid="model-quota-panel"], .prose, .markdown, pre, code, textarea, input, select, [contenteditable="true"]`
      )
    ) {
      return false;
    }
    const btn = el.closest('button, a, [role="button"], [role="menuitem"], [role="option"]');
    if (!btn) return false;
    if (
      btn.closest?.(
        '[data-testid="model-selector-scroll-container"], [role="listbox"]'
      )
    ) {
      return false;
    }
    const testId = String(btn.getAttribute?.("data-testid") || "").trim();
    const aria = String(btn.getAttribute?.("aria-label") || "").trim();
    const title = String(btn.getAttribute?.("title") || "").trim();
    const txt = String(btn.textContent || "").replace(/\s+/g, " ").trim();
    return (
      testId === "model-selector-view-usage" ||
      /view[\s_-]*usage/i.test(testId) ||
      /^view\s+usage$/i.test(aria) ||
      /^view\s+usage$/i.test(title) ||
      /^view\s+usage$/i.test(txt)
    );
  }

  function openSidebarUsageModal() {
    if (typeof document === "undefined" || !document.body) return null;
    if (typeof syncThemeClass === "function") syncThemeClass();
    closeSidebarUsageModal();

    const bd = document.createElement("div");
    bd.id = SIDEBAR_USAGE_MODAL_BACKDROP_ID;
    bd.setAttribute("data-agy-own", "1");
    bd.addEventListener("click", (ev) => {
      if (ev.target === bd) {
        closeSidebarUsageModal();
      }
    });

    const modal = document.createElement("div");
    modal.id = SIDEBAR_USAGE_MODAL_ID;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", "Usage & Quotas");

    const top = document.createElement("div");
    top.className = "agy-sidebar-usage-modal-top";
    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "agy-card-title";
    title.textContent = "Usage & Quotas";
    const subtitle = document.createElement("div");
    subtitle.className = "agy-card-sub";
    subtitle.textContent = "Account limits, quota remaining, and reset timers across active providers.";
    titleWrap.appendChild(title);
    titleWrap.appendChild(subtitle);

    const actions = document.createElement("div");
    actions.className = "agy-sidebar-usage-modal-actions";

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "agy-sidebar-usage-refresh";
    refreshBtn.title = "Refresh usage";
    refreshBtn.setAttribute("aria-label", "Refresh usage");
    refreshBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9L13.5 5.5"/><path d="M13.5 2.5v3h-3"/></svg>';
    refreshBtn.addEventListener("click", () => {
      const tasks = [];
      if (typeof refreshUsage === "function") tasks.push(Promise.resolve(refreshUsage(true)).catch(() => null));
      if (typeof ensurePersonaStateLoaded === "function") tasks.push(Promise.resolve(ensurePersonaStateLoaded()).catch(() => null));
      if (typeof ensureProvidersStateLoaded === "function") tasks.push(Promise.resolve(ensureProvidersStateLoaded()).catch(() => null));
      if (tasks.length > 0) {
        void Promise.all(tasks).then(() => enhanceOpenUsagePopup());
      } else {
        enhanceOpenUsagePopup();
      }
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "agy-add-modal-close";
    closeBtn.setAttribute("aria-label", "Close Usage dialog");
    closeBtn.title = "Close";
    closeBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    closeBtn.addEventListener("click", () => {
      closeSidebarUsageModal();
    });

    actions.appendChild(refreshBtn);
    actions.appendChild(closeBtn);
    top.appendChild(titleWrap);
    top.appendChild(actions);

    const body = document.createElement("div");
    body.className = "agy-sidebar-usage-modal-body";
    body.setAttribute("data-agy-usage-host", "sidebar-modal");
    const loading = document.createElement("div");
    loading.className = "agy-menu-usage-loading";
    loading.textContent = "Loading usage...";
    body.appendChild(loading);

    modal.appendChild(top);
    modal.appendChild(body);
    bd.appendChild(modal);
    document.body.appendChild(bd);

    enhanceOpenUsagePopup();
    const bgTasks = [];
    if (typeof refreshUsage === "function") bgTasks.push(Promise.resolve(refreshUsage(false)).catch(() => null));
    if (typeof ensurePersonaStateLoaded === "function") bgTasks.push(Promise.resolve(ensurePersonaStateLoaded()).catch(() => null));
    if (typeof ensureProvidersStateLoaded === "function") bgTasks.push(Promise.resolve(ensureProvidersStateLoaded()).catch(() => null));
    if (bgTasks.length > 0) {
      void Promise.all(bgTasks).then(() => {
        if (bd.isConnected !== false) enhanceOpenUsagePopup();
      });
    }
    return bd;
  }

  function enhanceOpenUsagePopup() {
    const nativePanels = Array.from(document.querySelectorAll('[data-testid="model-quota-panel"]'));
    const sidebarPanels = Array.from(
      document.querySelectorAll(
        '[data-agy-usage-host="sidebar-menu"], [data-agy-usage-host="right-sidebar"], [data-agy-usage-host="sidebar-modal"]'
      )
    );
    const panels = [...nativePanels, ...sidebarPanels];
    if (panels.length === 0) return;
    const nativePanelSet = new Set(nativePanels);
    const changedNativePanels = new Set();
    if (!latestStatus && typeof refreshStatus === "function") {
      void Promise.resolve(refreshStatus()).then(() => enhanceOpenUsagePopup()).catch(() => {});
    }
    if (!latestUsage && typeof refreshUsage === "function") {
      void Promise.resolve(refreshUsage(false)).then(() => enhanceOpenUsagePopup()).catch(() => {});
    }
    if (!cachedPersonaState) {
      void ensurePersonaStateLoaded().then(() => enhanceOpenUsagePopup());
    }
    if (!cachedProvidersState) {
      void ensureProvidersStateLoaded().then(() => enhanceOpenUsagePopup());
    } else if (cachedProvidersState?.freebuff?.connected) {
      void refreshFreebuffUsageIfStale(false);
    }
    if (!cachedPersonaState && !cachedProvidersState && !latestStatus) {
      for (const panel of nativePanels) {
        const listContainer =
          panel.querySelector('.overflow-y-auto.custom-scrollbar') ||
          panel.querySelector('.flex.flex-col.gap-1') ||
          panel;
        if (!listContainer.querySelector(".agy-menu-usage-loading") && !listContainer.querySelector(".agy-usage-matrix")) {
          const loading = document.createElement("div");
          loading.className = "agy-menu-usage-loading";
          loading.textContent = "Loading usage...";
          listContainer.appendChild(loading);
        }
      }
      return;
    }

    const accounts = Array.isArray(cachedPersonaState?.accounts)
      ? cachedPersonaState.accounts.filter((a) => a && typeof a === "object")
      : [];
    if (
      accounts.length === 0 ||
      accounts.some((a) => !a?.quota || !a?.plan) ||
      Date.now() - lastMinimaxLimitsFetchAt >= 60_000
    ) {
      void refreshMinimaxLimitsIfStale(false);
    }

    const cgState = cachedProvidersState?.chatgpt;
    const cgAccounts = Array.isArray(cgState?.accounts)
      ? cgState.accounts.filter((a) => a && a.inPool !== false)
      : [];
    if (cgState?.connected || cgAccounts.length > 0) {
      if (!cachedChatGptUsage || Date.now() - lastChatGptUsageFetchAt >= 60_000) {
        void refreshChatGptUsageIfStale(false);
      }
    }

    const buildCircularRingSvg = (pct) => {
      const clamped = pct === null ? 0 : Math.max(0, Math.min(100, pct));
      const r = 13;
      const c = 2 * Math.PI * r;
      const offset = c * (1 - clamped / 100);
      const strokeClass =
        pct === null
          ? "stroke-current"
          : pct < 10
            ? "stroke-red-500 dark:stroke-red-600"
            : pct < 25
              ? "stroke-yellow-500 dark:stroke-yellow-600"
              : "stroke-green-500 dark:stroke-green-600";
      return (
        '<svg viewBox="0 0 32 32" class="w-3.5 h-3.5 shrink-0" shape-rendering="geometricPrecision" aria-hidden="true">' +
        `<circle cx="16" cy="16" r="${r}" fill="none" stroke="currentColor" stroke-opacity="0.32" stroke-width="3.2" class="text-muted-foreground"/>` +
        `<circle cx="16" cy="16" r="${r}" fill="none" class="${strokeClass}" stroke-width="4" stroke-linecap="butt" ` +
        `stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" transform="rotate(-90 16 16)"/>` +
        "</svg>"
      );
    };

    const buildQuotaCell = (win, titlePrefix = "") => {
      const cell = document.createElement("span");
      cell.className = "agy-usage-cell tabular-nums";
      const pct =
        typeof win?.remainingFraction === "number" && Number.isFinite(win.remainingFraction)
          ? Math.max(0, Math.min(100, Math.round(win.remainingFraction * 100)))
          : null;
      const resetShort = win?.resetTime ? formatResetShort(win.resetTime) : "";
      if (pct !== null) {
        const ringWrap = document.createElement("span");
        ringWrap.className = "agy-usage-ring";
        ringWrap.innerHTML = buildCircularRingSvg(pct);
        cell.appendChild(ringWrap);
        const pctEl = document.createElement("span");
        pctEl.className = pct <= 20 ? "agy-usage-pct font-medium text-warning" : "agy-usage-pct text-muted-foreground";
        pctEl.textContent = `${pct}%`;
        cell.appendChild(pctEl);
        cell.title = `${titlePrefix ? `${titlePrefix}: ` : ""}${pct}% left${resetShort ? `, resets in ${resetShort}` : ""}`;
      } else {
        const dashEl = document.createElement("span");
        dashEl.className = "agy-usage-pct agy-usage-pct--label text-muted-foreground opacity-50";
        dashEl.textContent = win?.label ? String(win.label) : "--";
        cell.appendChild(dashEl);
        cell.title = `${titlePrefix ? `${titlePrefix}: ` : ""}${win?.label ? String(win.label) : "quota unknown"}${resetShort ? `, resets in ${resetShort}` : ""}`;
      }
      return cell;
    };

    const buildUsageSectionHead = (titleText, colLabels, colsClass) => {
      const head = document.createElement("div");
      head.className = `agy-usage-section-head ${colsClass}`;
      const titleEl = document.createElement("span");
      titleEl.className = "agy-usage-section-title";
      titleEl.textContent = titleText;
      head.appendChild(titleEl);
      for (const lbl of colLabels) {
        const c = document.createElement("span");
        c.className = "agy-usage-col-label";
        c.textContent = lbl;
        head.appendChild(c);
      }
      return head;
    };

    const buildUsageAcctRow = ({
      iconSvg,
      brand,
      plan,
      active,
      paused,
      pausedLabel = "Off",
      suspended,
      cooldownUntilMs,
      cells,
      colsClass,
      attrName = "data-agy-minimax-usage",
    }) => {
      const row = document.createElement("div");
      row.setAttribute(attrName, "1");
      row.className = `agy-usage-acct-row ${colsClass}`;
      if (active) row.setAttribute("data-active", "true");
      if (paused) row.setAttribute("data-excluded", "true");
      if (suspended) row.setAttribute("data-suspended", "true");

      const left = document.createElement("div");
      left.className = "agy-usage-acct-left";
      if (iconSvg) {
        const iconWrap = document.createElement("span");
        iconWrap.className = "agy-usage-acct-icon";
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.innerHTML = typeof uniqueLogoSvg === "function" ? uniqueLogoSvg(iconSvg) : iconSvg;
        left.appendChild(iconWrap);
      }
      const labelText = String(brand || "").trim() || "Account";
      const nameEl = document.createElement("span");
      nameEl.className = "agy-usage-acct-name";
      nameEl.textContent = labelText;
      nameEl.title = plan ? `${labelText} \u00b7 ${plan}` : labelText;
      left.appendChild(nameEl);

      if (plan) {
        const dotEl = document.createElement("span");
        dotEl.className = "agy-usage-acct-dot";
        dotEl.setAttribute("aria-hidden", "true");
        dotEl.textContent = "\u00b7";
        left.appendChild(dotEl);

        const planEl = document.createElement("span");
        planEl.className = "agy-usage-acct-plan";
        planEl.textContent = plan;
        left.appendChild(planEl);
      }
      if (suspended) {
        const sTag = document.createElement("span");
        sTag.className = "agy-usage-cooldown-badge";
        sTag.textContent = "Susp";
        left.appendChild(sTag);
      } else if (paused) {
        const offTag = document.createElement("span");
        offTag.className = "agy-usage-acct-tag";
        offTag.textContent = pausedLabel;
        left.appendChild(offTag);
      }
      const nowMs = Date.now();
      if (Number(cooldownUntilMs) > nowMs) {
        const cdBadge = document.createElement("span");
        cdBadge.className = "agy-usage-cooldown-badge";
        cdBadge.setAttribute("data-agy-usage-cooldown", "1");
        stampCooldownBadge(cdBadge, Number(cooldownUntilMs), "");
        left.appendChild(cdBadge);
      }
      row.appendChild(left);
      for (const cell of cells) {
        row.appendChild(cell);
      }
      return row;
    };

    const nowMs = Date.now();
    const agyProfiles = (Array.isArray(latestStatus?.profiles) ? latestStatus.profiles : [])
      .filter((p) => p && typeof p === "object" && String(p.authMethod || "").toLowerCase() !== "claude")
      .sort((a, b) => {
        const actDiff = Number(Boolean(b.active)) - Number(Boolean(a.active));
        if (actDiff !== 0) return actDiff;
        return Number(b.inPool !== false) - Number(a.inPool !== false);
      });

    const sortedMm = [...accounts].sort((a, b) => {
      const actDiff = Number(Boolean(b?.active)) - Number(Boolean(a?.active));
      if (actDiff !== 0) return actDiff;
      return Number(b?.inPool !== false) - Number(a?.inPool !== false);
    });

    const ocState = cachedProvidersState?.opencode;
    const ocAccounts = Array.isArray(ocState?.accounts) ? ocState.accounts : [];
    const ocEnabled = ocAccounts.some((a) => a && a.inPool !== false) || ocState?.freeModelsEnabled === true;
    const ocUsage = ocEnabled ? ocState?.usage : null;

    const cgSummary = cachedChatGptUsage && cachedChatGptUsage.connected ? cachedChatGptUsage : null;
    const cgSourceAccounts = Array.isArray(cgSummary?.accounts) && cgSummary.accounts.length > 0
      ? cgSummary.accounts.filter((a) => a && a.inPool !== false)
      : cgAccounts;
    const cgUsageObj = cgSummary?.usage || cgSourceAccounts[0]?.usage || null;
    const formatCgPlan = (raw) => {
      const s = String(raw || "").trim();
      if (!s) return "";
      return s
        .replace(/^chatgpt[_\s-]*/i, "")
        .replace(/[_-]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
    };

    const claudeState = cachedProvidersState?.claude;
    const claudeAccounts = Array.isArray(claudeState?.accounts)
      ? claudeState.accounts.filter((a) => a && typeof a === "object")
      : [];
    const claudeSnap = claudeState?.quotaSnapshot || null;

    const deepseekState = cachedProvidersState?.deepseek;
    const deepseekAccounts = Array.isArray(deepseekState?.accounts)
      ? deepseekState.accounts.filter((a) => a && typeof a === "object")
      : [];

    const aisState = cachedProvidersState?.aistudio;
    const aisAccounts = Array.isArray(aisState?.accounts)
      ? aisState.accounts.filter((a) => a && typeof a === "object")
      : [];

    const fbState = cachedProvidersState?.freebuff;
    const fbAccounts = Array.isArray(fbState?.accounts)
      ? fbState.accounts.filter((a) => a && typeof a === "object")
      : [];

    const sigParts = [
      agyProfiles
        .map((p) => `${p.name}:${p.active ? 1 : 0}:${p.inPool !== false ? 1 : 0}:${p.suspended ? 1 : 0}:${p.inCooldown ? Math.floor((p.cooldownRemainingSec || 0) / 30) : 0}:${getProfileRingSig(p.name)}`)
        .join(","),
      sortedMm
        .map((a) => `${a.id}:${a.plan || ""}:${a.active ? 1 : 0}:${a.inPool !== false ? 1 : 0}:${Math.round((Number(a.cooldownUntilMs) || 0) / 30000)}:${a.quota?.fiveHour?.remainingFraction ?? ""}:${a.quota?.weekly?.remainingFraction ?? ""}`)
        .join(","),
      claudeAccounts
        .map((a) => `${a.id || a.email}:${a.inPool !== false ? 1 : 0}:${Math.round((Number(a.cooldownUntilMs) || 0) / 30000)}`)
        .join(",") + `:${claudeSnap?.remainingFraction ?? claudeSnap?.frac ?? ""}`,
      cgSourceAccounts
        .map((a) => `${a.id || a.email}:${a.inPool !== false ? 1 : 0}:${Math.round((Number(a.cooldownUntilMs) || 0) / 30000)}:${a.usage?.fiveHour?.remainingFraction ?? ""}:${a.usage?.weekly?.remainingFraction ?? ""}`)
        .join(","),
      deepseekAccounts
        .map((a) => `${a.id || a.email}:${a.inPool !== false ? 1 : 0}`)
        .join(","),
      aisAccounts
        .map((a) => `${a.id || a.email}:${a.active ? 1 : 0}:${a.inPool !== false ? 1 : 0}:${Math.round((Number(a.cooldownUntilMs) || 0) / 30000)}:${a.usage?.fiveHour?.remainingFraction ?? ""}:${a.usage?.weekly?.remainingFraction ?? ""}`)
        .join(","),
      fbAccounts
        .map((a) => {
          const u = a.usage || fbState?.usage || null;
          return `${a.id || a.email}:${a.active ? 1 : 0}:${a.inPool !== false ? 1 : 0}:${Math.round((Number(a.cooldownUntilMs) || 0) / 30000)}:${u?.authExpired ? 1 : 0}:${u?.stale ? 1 : 0}:${u?.statusCode ?? ""}:${u?.daily?.remaining ?? ""}:${u?.daily?.limit ?? ""}:${u?.daily?.remainingFraction ?? ""}:${u?.wallet?.balance ?? ""}`;
        })
        .join(","),
      ocUsage ? `${ocUsage.fiveHour?.remainingFraction ?? ""}:${ocUsage.weekly?.remainingFraction ?? ""}` : "",
    ];
    const sig = sigParts.join("|");

    for (const panel of panels) {
      if (panel.dataset.agyUsageMatrixSig === sig && panel.querySelector(".agy-usage-matrix")) {
        if (nativePanelSet.has(panel)) {
          const existingContainer = typeof findUsagePopupContainer === "function" ? findUsagePopupContainer(panel) : panel;
          if (!existingContainer?.dataset?.agyUsagePosSig) changedNativePanels.add(panel);
        }
        continue;
      }
      for (const stale of panel.querySelectorAll('[data-agy-minimax-usage="1"], [data-agy-opencode-usage="1"], [data-agy-chatgpt-usage="1"], [data-agy-claude-usage="1"], [data-agy-aistudio-usage="1"], [data-agy-freebuff-usage="1"], .agy-usage-matrix')) {
        stale.remove();
      }
      const listContainer =
        panel.querySelector('.overflow-y-auto.custom-scrollbar') ||
        panel.querySelector('.flex.flex-col.gap-1') ||
        panel;

      const matrix = document.createElement("div");
      matrix.className = "agy-usage-matrix";
      matrix.setAttribute("data-agy-minimax-usage", "1");

      if (agyProfiles.length > 0) {
        matrix.appendChild(buildUsageSectionHead("Antigravity", ["G 5h", "G Wk", "C 5h", "C Wk"], "agy-usage-cols-4"));
        for (const p of agyProfiles) {
          const buckets = getProfileRingBuckets(p.name);
          const cells = buckets.map(({ col, bucket }) =>
            buildQuotaCell(
              bucket && !bucket.disabled ? bucket : null,
              col.title
            )
          );
          const cdUntilMs = p.inCooldown
            ? p.cooldownUntil
              ? Date.parse(p.cooldownUntil)
              : nowMs + (Number(p.cooldownRemainingSec) || 0) * 1000
            : 0;
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof GEMINI_LOGO_SVG === "string" ? GEMINI_LOGO_SVG : "",
              brand: "Gemini",
              plan: getProfilePlanLabel(p) || "",
              active: Boolean(p.active && p.inPool !== false),
              paused: p.inPool === false,
              suspended: Boolean(p.suspended),
              cooldownUntilMs: cdUntilMs,
              cells,
              colsClass: "agy-usage-cols-4",
              attrName: "data-agy-minimax-usage",
            })
          );
        }
      }

      const hasProviders =
        sortedMm.length > 0 ||
        claudeAccounts.length > 0 ||
        Boolean(claudeSnap?.hasAccounts) ||
        cgSourceAccounts.length > 0 ||
        Boolean(cgSummary || cgState?.connected) ||
        deepseekAccounts.length > 0 ||
        aisAccounts.length > 0 ||
        fbAccounts.length > 0 ||
        Boolean(ocUsage && (ocUsage.fiveHour || ocUsage.weekly));

      if (hasProviders) {
        matrix.appendChild(buildUsageSectionHead("Providers", ["5h", "Wk"], "agy-usage-cols-2"));

        for (const acct of sortedMm) {
          const mmPlan = String(acct.plan || (acct.authMode === "api-key" ? "API" : "OAuth")).trim();
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof MINIMAX_LOGO_SVG === "string" ? MINIMAX_LOGO_SVG : "",
              brand: "MiniMax",
              plan: mmPlan,
              active: Boolean(acct.active && acct.inPool !== false),
              paused: acct.inPool === false,
              pausedLabel: "Paused",
              suspended: false,
              cooldownUntilMs: Number(acct.cooldownUntilMs || 0),
              cells: [
                buildQuotaCell(acct.quota?.fiveHour || null, "MiniMax 5h"),
                buildQuotaCell(acct.quota?.weekly || null, "MiniMax Weekly"),
              ],
              colsClass: "agy-usage-cols-2",
              attrName: "data-agy-minimax-usage",
            })
          );
        }

        if (claudeAccounts.length > 0) {
          for (const acct of claudeAccounts) {
            const cUsage = acct.quota || acct.usage || null;
            const cFrac =
              typeof claudeSnap?.remainingFraction === "number" && Number.isFinite(claudeSnap.remainingFraction)
                ? claudeSnap.remainingFraction
                : typeof claudeSnap?.frac === "number" && Number.isFinite(claudeSnap.frac)
                  ? claudeSnap.frac
                  : null;
            const cFiveHour =
              cUsage?.fiveHour ||
              claudeSnap?.fiveHour ||
              { remainingFraction: cFrac, resetTime: claudeSnap?.resetTime || null };
            const cWeekly = cUsage?.weekly || claudeSnap?.weekly || null;
            const cFable = cUsage?.fable || claudeSnap?.fable || null;
            const cFablePct =
              typeof cFable?.remainingFraction === "number" && Number.isFinite(cFable.remainingFraction)
                ? Math.max(0, Math.min(100, Math.round(cFable.remainingFraction * 100)))
                : null;
            const basePlan = String(acct.plan || "").trim();
            const planLabel = cFablePct !== null ? (basePlan ? `${basePlan} \u00b7 Fable ${cFablePct}%` : `Fable ${cFablePct}%`) : basePlan;
            matrix.appendChild(
              buildUsageAcctRow({
                iconSvg: typeof CLAUDE_LOGO_SVG === "string" ? CLAUDE_LOGO_SVG : "",
                brand: "Claude",
                plan: planLabel,
                active: Boolean(acct.active && acct.inPool !== false),
                paused: acct.inPool === false,
                pausedLabel: "Paused",
                suspended: false,
                cooldownUntilMs: Number(acct.cooldownUntilMs || 0),
                cells: [
                  buildQuotaCell(cFiveHour, "Claude 5h"),
                  buildQuotaCell(cWeekly, "Claude Weekly"),
                ],
                colsClass: "agy-usage-cols-2",
                attrName: "data-agy-claude-usage",
              })
            );
          }
        } else if (claudeSnap?.hasAccounts) {
          const cFrac =
            typeof claudeSnap?.remainingFraction === "number" && Number.isFinite(claudeSnap.remainingFraction)
              ? claudeSnap.remainingFraction
              : typeof claudeSnap?.frac === "number" && Number.isFinite(claudeSnap.frac)
                ? claudeSnap.frac
                : null;
          const cFiveHour = claudeSnap?.fiveHour || { remainingFraction: cFrac, resetTime: claudeSnap?.resetTime || null };
          const cWeekly = claudeSnap?.weekly || null;
          const cFable = claudeSnap?.fable || null;
          const cFablePct =
            typeof cFable?.remainingFraction === "number" && Number.isFinite(cFable.remainingFraction)
              ? Math.max(0, Math.min(100, Math.round(cFable.remainingFraction * 100)))
              : null;
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof CLAUDE_LOGO_SVG === "string" ? CLAUDE_LOGO_SVG : "",
              brand: "Claude",
              plan: cFablePct !== null ? `Fable ${cFablePct}%` : "",
              active: true,
              paused: false,
              suspended: false,
              cooldownUntilMs: 0,
              cells: [
                buildQuotaCell(cFiveHour, "Claude 5h"),
                buildQuotaCell(cWeekly, "Claude Weekly"),
              ],
              colsClass: "agy-usage-cols-2",
              attrName: "data-agy-claude-usage",
            })
          );
        }

        if (cgSourceAccounts.length > 0) {
          for (const acct of cgSourceAccounts) {
            const gUsage = acct.usage || cgUsageObj || null;
            const gPlan = formatCgPlan(acct.planType || cgSummary?.planType || gUsage?.planType);
            matrix.appendChild(
              buildUsageAcctRow({
                iconSvg: typeof OPENAI_LOGO_SVG === "string" ? OPENAI_LOGO_SVG : "",
                brand: "ChatGPT",
                plan: gPlan,
                active: Boolean(acct.active && acct.inPool !== false),
                paused: acct.inPool === false,
                pausedLabel: "Paused",
                suspended: false,
                cooldownUntilMs: Number(acct.cooldownUntilMs || gUsage?.cooldownUntilMs || 0),
                cells: [
                  buildQuotaCell(gUsage?.fiveHour || null, "ChatGPT 5h"),
                  buildQuotaCell(gUsage?.weekly || null, "ChatGPT Weekly"),
                ],
                colsClass: "agy-usage-cols-2",
                attrName: "data-agy-chatgpt-usage",
              })
            );
          }
        } else if (cgSummary || cgState?.connected) {
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof OPENAI_LOGO_SVG === "string" ? OPENAI_LOGO_SVG : "",
              brand: "ChatGPT",
              plan: formatCgPlan(cgSummary?.planType || cgUsageObj?.planType),
              active: true,
              paused: false,
              suspended: false,
              cooldownUntilMs: Number(cgUsageObj?.cooldownUntilMs || 0),
              cells: [
                buildQuotaCell(cgUsageObj?.fiveHour || null, "ChatGPT 5h"),
                buildQuotaCell(cgUsageObj?.weekly || null, "ChatGPT Weekly"),
              ],
              colsClass: "agy-usage-cols-2",
              attrName: "data-agy-chatgpt-usage",
            })
          );
        }

        for (const acct of deepseekAccounts) {
          const dUsage = acct.quota || acct.usage || null;
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof DEEPSEEK_LOGO_SVG === "string" ? DEEPSEEK_LOGO_SVG : "",
              brand: "DeepSeek",
              plan: String(acct.plan || "").trim(),
              active: Boolean(acct.active && acct.inPool !== false),
              paused: acct.inPool === false,
              pausedLabel: "Paused",
              suspended: false,
              cooldownUntilMs: Number(acct.cooldownUntilMs || 0),
              cells: [
                buildQuotaCell(dUsage?.fiveHour || null, "DeepSeek 5h"),
                buildQuotaCell(dUsage?.weekly || null, "DeepSeek Weekly"),
              ],
              colsClass: "agy-usage-cols-2",
              attrName: "data-agy-minimax-usage",
            })
          );
        }

        for (const acct of aisAccounts) {
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof GEMINI_LOGO_SVG === "string" ? GEMINI_LOGO_SVG : "",
              brand: "AI Studio",
              plan: String(acct.plan || "API Key"),
              active: Boolean(acct.active && acct.inPool !== false),
              paused: acct.inPool === false,
              pausedLabel: "Paused",
              suspended: false,
              cooldownUntilMs: Number(acct.cooldownUntilMs || 0),
              cells: [
                buildQuotaCell(acct.usage?.fiveHour || null, "AI Studio 5h"),
                buildQuotaCell(acct.usage?.weekly || null, "AI Studio Weekly"),
              ],
              colsClass: "agy-usage-cols-2",
              attrName: "data-agy-aistudio-usage",
            })
          );
        }

        if (ocUsage && (ocUsage.fiveHour || ocUsage.weekly)) {
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof OPENCODE_LOGO_SVG === "string" ? OPENCODE_LOGO_SVG : "",
              brand: "OpenCode",
              plan: "Zen / Go",
              active: true,
              paused: false,
              suspended: false,
              cooldownUntilMs: 0,
              cells: [
                buildQuotaCell(ocUsage.fiveHour || null, "OpenCode 5h"),
                buildQuotaCell(ocUsage.weekly || null, "OpenCode Weekly"),
              ],
              colsClass: "agy-usage-cols-2",
              attrName: "data-agy-opencode-usage",
            })
          );
        }

        for (const acct of fbAccounts) {
          const fbUsage = acct.usage || fbState?.usage || null;
          const fbPlanBase = String(fbUsage?.plan || acct.plan || "Free").trim();
          const fbLastKnownDaily = fbUsage?.lastKnownUsage?.daily || null;
          const fbPlanLabel = fbUsage?.accountSuspended
            ? "Suspended"
            : fbUsage?.authExpired
              ? "Re-sign in"
              : fbUsage?.daily
                ? `${fbPlanBase} · ${fbUsage.daily.remaining}/${fbUsage.daily.limit} FB`
                : fbPlanBase;
          const fbStaleNote = fbUsage?.stale && fbUsage?.fetchedAtMs
            ? ` (cached ${new Date(fbUsage.fetchedAtMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`
            : "";
          const fbDailyTitle = fbUsage?.accountSuspended
            ? `${fbUsage.error || "Freebuff account is suspended"}${fbLastKnownDaily ? ` (last known: ${fbLastKnownDaily.remaining}/${fbLastKnownDaily.limit} Freebucks)` : ""}`
            : fbUsage?.authExpired
              ? `${fbUsage.error || "Freebuff auth expired; re-sign in"}${fbLastKnownDaily ? ` (last known: ${fbLastKnownDaily.remaining}/${fbLastKnownDaily.limit} Freebucks)` : ""}`
              : fbUsage?.daily
                ? `Freebuff Daily (${fbUsage.daily.remaining}/${fbUsage.daily.limit} Freebucks)${fbStaleNote}`
                : "Freebuff Daily";
          const fbDailyBucket = fbUsage?.accountSuspended
            ? (fbUsage.fiveHour || { remainingFraction: null, resetTime: null, label: "Suspended" })
            : fbUsage?.authExpired
              ? (fbUsage.fiveHour || { remainingFraction: null, resetTime: null, label: "Re-sign in" })
              : (fbUsage?.daily || fbUsage?.fiveHour || (fbUsage?.statusCode ? { remainingFraction: null, resetTime: null, label: `HTTP ${fbUsage.statusCode}` } : null));
          const fbWalletBucket = fbUsage?.accountSuspended || fbUsage?.authExpired
            ? (fbUsage.weekly || (fbLastKnownDaily
                ? { remainingFraction: null, resetTime: fbLastKnownDaily.resetTime || null, label: `${fbLastKnownDaily.remaining}/${fbLastKnownDaily.limit} FB` }
                : { remainingFraction: null, resetTime: null, label: `HTTP ${fbUsage.statusCode || (fbUsage.accountSuspended ? 403 : 401)}` }))
            : (fbUsage?.weekly || (fbUsage?.wallet ? { remainingFraction: null, resetTime: fbUsage.wallet.nextBonusAt || null, label: `${fbUsage.wallet.balance ?? 0} FB` } : null));
          const fbWalletTitle = fbUsage?.accountSuspended
            ? fbLastKnownDaily
              ? `Last known Freebuff daily balance (${fbLastKnownDaily.remaining}/${fbLastKnownDaily.limit} Freebucks)`
              : fbUsage.error || "Freebuff account suspended (HTTP 403)"
            : fbUsage?.authExpired
              ? fbLastKnownDaily
                ? `Last known Freebuff daily balance (${fbLastKnownDaily.remaining}/${fbLastKnownDaily.limit} Freebucks)`
                : `Freebuff auth error (HTTP ${fbUsage.statusCode || 401})`
              : `Freebuff Wallet (${fbUsage?.wallet?.balance ?? 0} Freebucks)`;
          matrix.appendChild(
            buildUsageAcctRow({
              iconSvg: typeof FREEBUFF_LOGO_SVG === "string" ? FREEBUFF_LOGO_SVG : "",
              brand: "Freebuff",
              plan: fbPlanLabel,
              active: Boolean(acct.active && acct.inPool !== false),
              paused: acct.inPool === false,
              pausedLabel: "Paused",
              suspended: Boolean(fbUsage?.accountSuspended),
              cooldownUntilMs: Number(acct.cooldownUntilMs || 0),
              cells: [
                buildQuotaCell(fbDailyBucket, fbDailyTitle),
                buildQuotaCell(fbWalletBucket, fbWalletTitle),
              ],
              colsClass: "agy-usage-cols-2",
              attrName: "data-agy-freebuff-usage",
            })
          );
        }
      }

      if (matrix.childElementCount > 0) {
        for (const placeholder of panel.querySelectorAll(".agy-menu-usage-loading")) {
          placeholder.remove();
        }
        listContainer.appendChild(matrix);
        if (panel.getAttribute("data-agy-usage-host") === "sidebar-menu") {
          const sub = panel.closest(".agy-menu-submenu");
          const wrap = sub?.closest(".agy-menu-item-wrap");
          if (wrap && sub && (wrap.dataset.open === "1" || (sub.offsetWidth || 0) > 0)) {
            positionSubmenu(wrap, sub);
          }
        }
      }
      panel.dataset.agyUsageMatrixSig = sig;
      if (nativePanelSet.has(panel)) changedNativePanels.add(panel);
    }

    if (changedNativePanels.size > 0) {
      for (const panel of changedNativePanels) {
        repositionUsagePopup(panel);
      }
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          for (const panel of changedNativePanels) {
            if (panel.isConnected === false) continue;
            repositionUsagePopup(panel, null, true);
          }
        });
      }
    }
  }

  function buildPersonaModCard() {
    const card = document.createElement("div");
    card.className = "agy-card agy-persona-mod-card";

    const head = document.createElement("div");
    head.className = "agy-persona-mod-head";
    const title = document.createElement("div");
    title.className = "agy-persona-mod-title";
    title.textContent = "Persona Base Models";
    const sub = document.createElement("span");
    sub.className = "agy-persona-mod-sub";
    sub.textContent = "Choose the underlying model for each persona";
    head.appendChild(title);
    head.appendChild(sub);
    card.appendChild(head);

    const listEl = document.createElement("div");
    listEl.className = "agy-persona-mod-list";
    card.appendChild(listEl);

    const renderRows = (state) => {
      listEl.innerHTML = "";
      const personas = Array.isArray(state?.personas) ? state.personas : [];
      if (personas.length === 0) {
        const empty = document.createElement("div");
        empty.className = "agy-persona-mod-empty";
        empty.textContent = "No persona JSONs found in ~/.config/agentic-patches/personas or ~/src/estrohelp/internal/persona.";
        listEl.appendChild(empty);
        return;
      }
      for (const p of personas) {
        const row = document.createElement("div");
        row.className = "agy-persona-mod-row";

        const left = document.createElement("div");
        left.className = "agy-persona-mod-row-left";
        const iconWrap = document.createElement("span");
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.className = "agy-persona-mod-logo";
        iconWrap.innerHTML = uniqueLogoSvg(KALI_LOGO_SVG);
        const label = document.createElement("span");
        label.className = "agy-persona-mod-name";
        const base = getPersonaChosenBase(state, p.id);
        label.textContent = p.name;
        label.title = `${p.name} (${getPersonaBaseLabel(state, base)})`;
        left.appendChild(iconWrap);
        left.appendChild(label);

        const sel = document.createElement("select");
        sel.className = "agy-persona-mod-select";
        sel.setAttribute("aria-label", `Base model for ${p.name}`);
        populateBaseModelSelect(sel, state, base);
        sel.addEventListener("change", async () => {
          const nextBase = sel.value;
          label.title = `${p.name} (${getPersonaBaseLabel(cachedPersonaState || state, nextBase)})`;
          const patch = { personaBaseModels: { [p.id]: nextBase } };
          if ((cachedPersonaState || state)?.activeVariantId?.startsWith(`${p.id}@`)) {
            patch.activeVariantId = `${p.id}@${nextBase}`;
          }
          await savePersonaConfigPatch(patch).catch(() => {});
        });
        row.appendChild(left);
        row.appendChild(sel);
        listEl.appendChild(row);
      }

      const mmToggles = [
        {
          key: "useMinimaxCodePrompt",
          title: "MiniMax Code system prompt",
          sub: "Use mavis Harness, Judgment & Delivery prompt for direct MiniMax models",
        },
        {
          key: "useMinimaxCodeToolDefs",
          title: "MiniMax Code tool conventions",
          sub: "Enrich tool descriptions with MiniMax Code guidance (preserves native schemas)",
        },
      ];
      for (const item of mmToggles) {
        const row = document.createElement("div");
        row.className = "agy-persona-mod-row agy-persona-mod-toggle-row";

        const left = document.createElement("div");
        left.className = "agy-persona-mod-toggle-meta";
        const t = document.createElement("span");
        t.className = "agy-persona-mod-name";
        t.textContent = item.title;
        const s = document.createElement("span");
        s.className = "agy-persona-mod-sub";
        s.textContent = item.sub;
        left.appendChild(t);
        left.appendChild(s);

        const sw = document.createElement("label");
        sw.className = "agy-provider-switch";
        sw.style.flexShrink = "0";
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.setAttribute("role", "switch");
        toggle.className = "agy-provider-toggle";
        toggle.checked = state?.[item.key] !== false;
        toggle.setAttribute("aria-label", item.title);
        toggle.setAttribute("aria-checked", toggle.checked ? "true" : "false");
        toggle.setAttribute("data-agy-minimax-code-toggle", item.key);
        toggle.addEventListener("change", () => {
          const next = Boolean(toggle.checked);
          toggle.setAttribute("aria-checked", next ? "true" : "false");
          void savePersonaConfigPatch({ [item.key]: next }).catch(() => {});
        });
        const track = document.createElement("span");
        track.className = "agy-provider-switch-track";
        sw.appendChild(toggle);
        sw.appendChild(track);

        row.appendChild(left);
        row.appendChild(sw);
        listEl.appendChild(row);
      }

    };

    void ensurePersonaStateLoaded().then((st) => {
      if (st) renderRows(st);
      if (!cachedProvidersState) {
        void ensureProvidersStateLoaded().then(() => {
          if (cachedPersonaState || st) renderRows(cachedPersonaState || st);
        });
      }
    });
    return card;
  }

  function buildChatGptModelsCard() {
    const card = document.createElement("div");
    card.className = "agy-card agy-opencode-free-card";
    card.setAttribute("data-agy-chatgpt-card", "1");

    const row = document.createElement("div");
    row.className = "agy-opencode-free-row";

    const meta = document.createElement("div");
    meta.className = "agy-opencode-free-meta";

    const head = document.createElement("div");
    head.className = "agy-opencode-free-head";

    const logo = document.createElement("span");
    logo.className = "agy-persona-mod-logo";
    logo.setAttribute("aria-hidden", "true");
    logo.innerHTML = uniqueLogoSvg(OPENAI_LOGO_SVG);

    const title = document.createElement("span");
    title.className = "agy-persona-mod-title";
    title.textContent = "ChatGPT Models";

    const statusPill = document.createElement("span");
    statusPill.className = "agy-opencode-free-status";
    statusPill.setAttribute("data-agy-chatgpt-status", "1");

    head.appendChild(logo);
    head.appendChild(title);
    head.appendChild(statusPill);

    const summary = document.createElement("div");
    summary.className = "agy-persona-mod-sub";
    summary.setAttribute("data-agy-chatgpt-summary", "1");

    meta.appendChild(head);
    meta.appendChild(summary);

    const actions = document.createElement("div");
    actions.className = "agy-opencode-actions";

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    allBtn.setAttribute("data-agy-chatgpt-all", "1");
    allBtn.textContent = "All";

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    clearBtn.setAttribute("data-agy-chatgpt-clear", "1");
    clearBtn.textContent = "Clear";

    actions.appendChild(allBtn);
    actions.appendChild(clearBtn);

    row.appendChild(meta);
    row.appendChild(actions);
    card.appendChild(row);

    const filterInput = document.createElement("input");
    filterInput.type = "search";
    filterInput.className = "agy-input agy-opencode-filter-input";
    filterInput.placeholder = "Filter ChatGPT models...";
    filterInput.setAttribute("aria-label", "Filter ChatGPT models");
    filterInput.setAttribute("data-agy-chatgpt-filter", "1");
    card.appendChild(filterInput);

    const checklistEl = document.createElement("div");
    checklistEl.className = "agy-opencode-checklist";
    checklistEl.setAttribute("data-agy-chatgpt-checklist", "1");
    checklistEl.setAttribute("role", "group");
    checklistEl.setAttribute("aria-label", "ChatGPT models");
    card.appendChild(checklistEl);

    let filterQuery = "";
    let saveInFlight = false;

    const getModels = () => {
      const cg = cachedProvidersState?.chatgpt || cachedPersonaState?.providers?.chatgpt;
      const list = Array.isArray(cg?.allModels) && cg.allModels.length > 0
        ? cg.allModels
        : Array.isArray(cg?.catalog)
          ? cg.catalog
          : [];
      return list.filter((m) => m && m.id);
    };

    const getEnabledSet = () => {
      const cg = cachedProvidersState?.chatgpt || cachedPersonaState?.providers?.chatgpt;
      const enabled = Array.isArray(cg?.enabledModels)
        ? cg.enabledModels
        : Array.isArray(cachedPersonaState?.chatgptEnabledModels)
          ? cachedPersonaState.chatgptEnabledModels
          : getModels().map((m) => String(m.id));
      return new Set(enabled.map((id) => String(id).trim().toLowerCase()));
    };

    const saveEnabled = async (nextIds, apiBody) => {
      if (saveInFlight) return;
      saveInFlight = true;
      allBtn.disabled = true;
      clearBtn.disabled = true;
      try {
        const res = await personaApiFetch("/_agy/providers/chatgpt/enabled-models", {
          method: "POST",
          body: apiBody || { enabledModels: nextIds },
        });
        if (res?.chatgpt) {
          cachedProvidersState = {
            ...(cachedProvidersState || {}),
            ...res,
            chatgpt: {
              ...(cachedProvidersState?.chatgpt || {}),
              ...res.chatgpt,
            },
          };
          if (cachedPersonaState && typeof cachedPersonaState === "object") {
            cachedPersonaState = {
              ...cachedPersonaState,
              chatgptEnabledModels: Array.isArray(res.chatgpt.enabledModels) ? res.chatgpt.enabledModels : nextIds,
              chatgptModels: Array.isArray(res.chatgpt.models) ? res.chatgpt.models : [],
            };
          }
        }
        renderList();
        enhanceOpenModelDropdown(true);
        void orchestratorModelRolesPatch?.syncSwarmPersonaCustomModels?.(
          cachedPersonaState,
          cachedProvidersState,
          { bypassBackoff: true }
        );
      } catch {} finally {
        saveInFlight = false;
        allBtn.disabled = false;
        clearBtn.disabled = false;
      }
    };

    const renderList = () => {
      const models = getModels();
      const enabledSet = getEnabledSet();
      const cg = cachedProvidersState?.chatgpt || cachedPersonaState?.providers?.chatgpt;
      const onCount = models.filter((m) => enabledSet.has(String(m.id).trim().toLowerCase())).length;
      statusPill.textContent = models.length > 0 ? `${onCount}/${models.length} on` : `${onCount} on`;
      statusPill.setAttribute("data-enabled", onCount > 0 ? "true" : "false");
      summary.textContent = cg?.connected
        ? "Tick models to show in the ChatGPT submenu and Orchestrator picker."
        : "Sign in to ChatGPT under Accounts to call these models.";

      const q = filterQuery.trim().toLowerCase();
      checklistEl.replaceChildren();
      let shown = 0;
      for (const m of models) {
        const idStr = String(m.id);
        const nameStr = String(m.label || m.name || humanizeModelId("chatgpt", idStr));
        const hay = `${nameStr} ${idStr}`.toLowerCase();
        if (q && !hay.includes(q)) continue;
        shown += 1;

        const isChecked = enabledSet.has(idStr.trim().toLowerCase());
        const item = document.createElement("label");
        item.className = "agy-opencode-model-row";
        item.setAttribute("data-agy-chatgpt-model-row", idStr);
        item.setAttribute("data-checked", isChecked ? "true" : "false");

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "agy-opencode-model-check";
        cb.setAttribute("data-agy-chatgpt-model-check", idStr);
        cb.setAttribute("aria-label", nameStr);
        cb.checked = isChecked;
        cb.addEventListener("change", () => {
          const nextChecked = Boolean(cb.checked);
          const nextSet = getEnabledSet();
          if (nextChecked) nextSet.add(idStr.trim().toLowerCase());
          else nextSet.delete(idStr.trim().toLowerCase());
          void saveEnabled([...nextSet], { modelId: idStr, enabled: nextChecked });
        });

        const iconWrap = document.createElement("span");
        iconWrap.className = "agy-opencode-model-icon";
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.innerHTML = uniqueLogoSvg(pickModelLogoSvg("chatgpt", idStr, OPENAI_LOGO_SVG));

        const nameEl = document.createElement("span");
        nameEl.className = "agy-opencode-model-name";
        nameEl.textContent = nameStr;

        item.appendChild(cb);
        item.appendChild(iconWrap);
        item.appendChild(nameEl);
        checklistEl.appendChild(item);
      }
      if (shown === 0) {
        const empty = document.createElement("div");
        empty.className = "agy-opencode-empty";
        empty.textContent = q ? "No matching ChatGPT models." : "No ChatGPT models loaded yet.";
        checklistEl.appendChild(empty);
      }
    };

    allBtn.addEventListener("click", () => {
      const allIds = getModels().map((m) => String(m.id).trim().toLowerCase());
      void saveEnabled(allIds, { enabledModels: allIds });
    });
    clearBtn.addEventListener("click", () => {
      void saveEnabled([], { enabledModels: [] });
    });
    filterInput.addEventListener("input", () => {
      filterQuery = filterInput.value || "";
      renderList();
    });

    card.__syncChatGpt = renderList;
    renderList();
    return card;
  }

  function buildFreebuffModelsCard() {
    const card = document.createElement("div");
    card.className = "agy-card agy-opencode-free-card";
    card.setAttribute("data-agy-freebuff-card", "1");

    const row = document.createElement("div");
    row.className = "agy-opencode-free-row";

    const meta = document.createElement("div");
    meta.className = "agy-opencode-free-meta";

    const head = document.createElement("div");
    head.className = "agy-opencode-free-head";

    const logo = document.createElement("span");
    logo.className = "agy-persona-mod-logo";
    logo.setAttribute("aria-hidden", "true");
    logo.innerHTML = uniqueLogoSvg(FREEBUFF_LOGO_SVG);

    const title = document.createElement("span");
    title.className = "agy-persona-mod-title";
    title.textContent = "Freebuff Models";

    const statusPill = document.createElement("span");
    statusPill.className = "agy-opencode-free-status";
    statusPill.setAttribute("data-agy-freebuff-status", "1");

    head.appendChild(logo);
    head.appendChild(title);
    head.appendChild(statusPill);

    const summary = document.createElement("div");
    summary.className = "agy-persona-mod-sub";
    summary.setAttribute("data-agy-freebuff-summary", "1");

    meta.appendChild(head);
    meta.appendChild(summary);

    const actions = document.createElement("div");
    actions.className = "agy-opencode-actions";

    const transportBtn = document.createElement("button");
    transportBtn.type = "button";
    transportBtn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    transportBtn.setAttribute("data-agy-freebuff-transport", "1");
    transportBtn.textContent = "Direct API";

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    refreshBtn.textContent = "Refresh";

    const top5Btn = document.createElement("button");
    top5Btn.type = "button";
    top5Btn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    top5Btn.textContent = "Top 5";

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    clearBtn.textContent = "Clear";

    actions.appendChild(transportBtn);
    actions.appendChild(refreshBtn);
    actions.appendChild(top5Btn);
    actions.appendChild(clearBtn);

    row.appendChild(meta);
    row.appendChild(actions);
    card.appendChild(row);

    const filterInput = document.createElement("input");
    filterInput.type = "search";
    filterInput.className = "agy-input agy-opencode-filter-input";
    filterInput.placeholder = "Filter Freebuff models...";
    filterInput.setAttribute("aria-label", "Filter Freebuff models");
    filterInput.setAttribute("data-agy-freebuff-filter", "1");
    card.appendChild(filterInput);

    const checklistEl = document.createElement("div");
    checklistEl.className = "agy-opencode-checklist";
    checklistEl.setAttribute("data-agy-freebuff-checklist", "1");
    checklistEl.setAttribute("role", "group");
    checklistEl.setAttribute("aria-label", "Freebuff models");
    card.appendChild(checklistEl);

    let filterQuery = "";
    let saveInFlight = false;

    const getModels = () => {
      const fb = cachedProvidersState?.freebuff || cachedPersonaState?.providers?.freebuff;
      const list = Array.isArray(fb?.allModels) ? fb.allModels : Array.isArray(fb?.catalog) ? fb.catalog : [];
      return list.filter((m) => m && (m.id || m.key));
    };

    const getEnabledSet = () => {
      const fb = cachedProvidersState?.freebuff || cachedPersonaState?.providers?.freebuff;
      const enabled = Array.isArray(fb?.enabledModels)
        ? fb.enabledModels
        : Array.isArray(cachedPersonaState?.freebuffEnabledModels)
          ? cachedPersonaState.freebuffEnabledModels
          : [];
      return new Set(enabled.map((id) => String(id)));
    };

    const saveEnabled = async (nextIds) => {
      if (saveInFlight) return;
      saveInFlight = true;
      try {
        const res = await personaApiFetch("/_agy/providers/freebuff/enabled-models", {
          method: "POST",
          body: { enabledModels: nextIds },
        });
        if (res?.freebuff) cachedProvidersState = res;
        if (cachedPersonaState && res?.freebuff) {
          cachedPersonaState = {
            ...cachedPersonaState,
            freebuffEnabledModels: res.freebuff.enabledModels,
            freebuffAllModels: res.freebuff.allModels,
            freebuffModels: res.freebuff.models,
          };
        }
        if (typeof scheduleSwarmCatalogSync === "function") scheduleSwarmCatalogSync();
        renderList();
      } catch {} finally {
        saveInFlight = false;
      }
    };

    const renderList = () => {
      const models = getModels();
      const enabledSet = getEnabledSet();
      const fb = cachedProvidersState?.freebuff || cachedPersonaState?.providers?.freebuff;
      const source = fb?.catalogSource === "server" ? "live catalog" : "fallback catalog";
      const fbUsage = fb?.usage || null;
      const fbTransport = fb?.transport === "cli" ? "cli" : "direct";
      const fbCli = fb?.cli || null;
      transportBtn.textContent = fbTransport === "cli" ? "CLI Session" : "Direct API";
      const cliVerLabel = fbCli?.installed ? `freebuff ${fbCli.version || "installed"}` : "freebuff CLI not found";
      const cliAuthLabel = fbCli?.signedIn ? `signed in (${fbCli.email || "CLI"})` : "not signed in";
      transportBtn.title = `Route: ${fbTransport === "cli" ? "CLI Session (live credentials)" : "Direct API (fast route)"} | ${cliVerLabel}, ${cliAuthLabel}. Click to switch.`;
      const routeLabel = fbTransport === "cli" ? "CLI session" : "Direct API";
      statusPill.textContent = fbUsage?.accountSuspended
        ? "Suspended"
        : fbUsage?.authExpired
          ? "Re-sign in"
          : `${enabledSet.size} on`;
      summary.textContent = fbUsage?.accountSuspended
        ? `${models.length} models (${source}; ${routeLabel}; account suspended)`
        : fbUsage?.authExpired
          ? `${models.length} models (${source}; ${routeLabel}; token expired, re-sign in under Accounts)`
          : fb?.connected
            ? `${models.length} models (${source}; ${routeLabel}${fbUsage?.daily ? ` · ${fbUsage.daily.remaining}/${fbUsage.daily.limit} FB left` : ""})`
            : `${models.length} models (${source}; ${routeLabel}; sign in to call)`;

      const q = String(filterQuery || "").trim().toLowerCase();
      const filtered = q
        ? models.filter((m) => {
            const hay = `${m.id || m.key || ""} ${m.displayName || m.name || ""} ${m.tagline || m.description || ""}`.toLowerCase();
            return hay.includes(q);
          })
        : models;

      checklistEl.replaceChildren();
      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "agy-persona-mod-sub";
        empty.style.padding = "8px 10px";
        empty.textContent = q ? "No Freebuff models match your filter." : "No Freebuff models loaded yet.";
        checklistEl.appendChild(empty);
        return;
      }
      for (const m of filtered) {
        const id = String(m.key || m.id || "");
        const checked = enabledSet.has(id);
        const item = document.createElement("label");
        item.className = "agy-opencode-model-row";
        item.dataset.checked = checked ? "true" : "false";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "agy-opencode-model-check";
        cb.checked = checked;
        cb.addEventListener("change", () => {
          const next = getEnabledSet();
          if (cb.checked) next.add(id);
          else next.delete(id);
          void saveEnabled(Array.from(next));
        });
        const icon = document.createElement("span");
        icon.className = "agy-opencode-model-icon";
        icon.innerHTML = uniqueLogoSvg(pickModelLogoSvg("freebuff", `${m.displayName || m.name || ""} ${id}`, FREEBUFF_LOGO_SVG));
        const textWrap = document.createElement("div");
        textWrap.style.minWidth = "0";
        textWrap.style.flex = "1";
        const nameEl = document.createElement("div");
        nameEl.style.fontSize = "12px";
        nameEl.style.fontWeight = "500";
        nameEl.textContent = m.displayName || m.name || id;
        const subEl = document.createElement("div");
        subEl.className = "agy-persona-mod-sub";
        subEl.style.fontSize = "11px";
        const parts = [];
        if (m.tagline || m.description) parts.push(m.tagline || m.description);
        if (typeof m.price === "number" && Number.isFinite(m.price)) {
          parts.push(m.price === 0 ? "free" : `${m.price} FB`);
        }
        if (m.access === "locked" || m.availability === "locked") parts.push("plan required");
        else if (m.availability === "unavailable") parts.push("unavailable");
        if (m.premium) parts.push("premium");
        if (Array.isArray(m.efforts) && m.efforts.length > 0) parts.push(`efforts: ${m.efforts.join("/")}`);
        subEl.textContent = parts.join(" | ");
        textWrap.appendChild(nameEl);
        if (subEl.textContent) textWrap.appendChild(subEl);
        item.appendChild(cb);
        item.appendChild(icon);
        item.appendChild(textWrap);
        checklistEl.appendChild(item);
      }
    };

    filterInput.addEventListener("input", () => {
      filterQuery = filterInput.value || "";
      renderList();
    });
    transportBtn.addEventListener("click", async () => {
      const fb = cachedProvidersState?.freebuff || cachedPersonaState?.providers?.freebuff;
      const nextMode = fb?.transport === "cli" ? "direct" : "cli";
      transportBtn.disabled = true;
      try {
        const res = await personaApiFetch("/_agy/providers/freebuff/transport", {
          method: "POST",
          body: { transport: nextMode },
        });
        if (res?.freebuff) cachedProvidersState = res;
        renderList();
        if (accountsTabActive) renderAccountsViewContent(true);
      } catch {} finally {
        transportBtn.disabled = false;
      }
    });
    refreshBtn.addEventListener("click", async () => {
      refreshBtn.disabled = true;
      try {
        const res = await personaApiFetch("/_agy/providers/freebuff/refresh-catalog", { method: "POST" });
        if (res?.freebuff) cachedProvidersState = res;
        const usageRes = await personaApiFetch("/_agy/providers/freebuff/usage", { method: "POST" }).catch(() => null);
        if (usageRes?.freebuff) cachedProvidersState = usageRes;
        renderList();
        if (accountsTabActive) renderAccountsViewContent(true);
      } catch {} finally {
        refreshBtn.disabled = false;
      }
    });
    top5Btn.addEventListener("click", () => {
      const top5 = getModels().slice(0, 5).map((m) => String(m.key || m.id || ""));
      void saveEnabled(top5);
    });
    clearBtn.addEventListener("click", () => {
      void saveEnabled([]);
    });

    renderList();
    if (!cachedProvidersState) {
      void ensureProvidersStateLoaded().then(() => renderList());
    }
    return card;
  }

  function buildOpencodeFreeModelsCard() {
    const card = document.createElement("div");
    card.className = "agy-card agy-opencode-free-card";
    card.setAttribute("data-agy-opencode-free-card", "1");

    const row = document.createElement("div");
    row.className = "agy-opencode-free-row";

    const meta = document.createElement("div");
    meta.className = "agy-opencode-free-meta";

    const head = document.createElement("div");
    head.className = "agy-opencode-free-head";

    const logo = document.createElement("span");
    logo.className = "agy-persona-mod-logo";
    logo.setAttribute("aria-hidden", "true");
    logo.innerHTML = uniqueLogoSvg(OPENCODE_LOGO_SVG);

    const title = document.createElement("span");
    title.className = "agy-persona-mod-title";
    title.textContent = "OpenCode Models (Zen / Go)";

    const statusPill = document.createElement("span");
    statusPill.className = "agy-opencode-free-status";
    statusPill.setAttribute("data-agy-opencode-free-status", "1");

    head.appendChild(logo);
    head.appendChild(title);
    head.appendChild(statusPill);

    const summary = document.createElement("div");
    summary.className = "agy-persona-mod-sub";
    summary.setAttribute("data-agy-opencode-free-summary", "1");

    meta.appendChild(head);
    meta.appendChild(summary);

    const actions = document.createElement("div");
    actions.className = "agy-opencode-actions";

    const top5Btn = document.createElement("button");
    top5Btn.type = "button";
    top5Btn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    top5Btn.setAttribute("data-agy-opencode-top5", "1");
    top5Btn.textContent = "Top 5";

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "agy-btn agy-btn--subtle agy-opencode-action-btn";
    clearBtn.setAttribute("data-agy-opencode-clear", "1");
    clearBtn.textContent = "Clear";

    actions.appendChild(top5Btn);
    actions.appendChild(clearBtn);

    row.appendChild(meta);
    row.appendChild(actions);
    card.appendChild(row);

    const filterInput = document.createElement("input");
    filterInput.type = "search";
    filterInput.className = "agy-input agy-opencode-filter-input";
    filterInput.placeholder = "Filter OpenCode models...";
    filterInput.setAttribute("aria-label", "Filter OpenCode models");
    filterInput.setAttribute("data-agy-opencode-filter", "1");
    card.appendChild(filterInput);

    const checklistEl = document.createElement("div");
    checklistEl.className = "agy-opencode-checklist";
    checklistEl.setAttribute("data-agy-opencode-checklist", "1");
    checklistEl.setAttribute("role", "group");
    checklistEl.setAttribute("aria-label", "OpenCode models");
    card.appendChild(checklistEl);

    let filterQuery = "";
    let saveInFlight = false;

    const formatContextWindow = (ctx) => {
      const n = Number(ctx);
      if (!Number.isFinite(n) || n <= 0) return "";
      if (n >= 1000000) {
        const m = n / 1000000;
        return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1).replace(/\.0$/, "")}M`;
      }
      if (n >= 1000) {
        return `${Math.round(n / 1000)}k`;
      }
      return String(Math.round(n));
    };

    const getAllOpencodeModels = () => {
      const oc = cachedProvidersState?.opencode;
      const fromProv = Array.isArray(oc?.allModels) && oc.allModels.length > 0
        ? oc.allModels
        : getProviderCatalog("opencode");
      const fromPersona = Array.isArray(cachedPersonaState?.opencodeAllModels)
        ? cachedPersonaState.opencodeAllModels
        : [];
      const list = fromProv.length > 0 ? fromProv : fromPersona;
      return [...list]
        .filter((m) => m && m.id)
        .sort((a, b) => {
          const ar = Number.isFinite(Number(a?.rankScore)) ? Number(a.rankScore) : -1;
          const br = Number.isFinite(Number(b?.rankScore)) ? Number(b.rankScore) : -1;
          if (br !== ar) return br - ar;
          return String(a?.name || a?.label || a?.id || "").localeCompare(
            String(b?.name || b?.label || b?.id || "")
          );
        });
    };

    const getEnabledModelSet = () => {
      const oc = cachedProvidersState?.opencode;
      if (Array.isArray(oc?.enabledModels)) {
        return new Set(oc.enabledModels.map((id) => String(id)));
      }
      if (Array.isArray(cachedPersonaState?.opencodeEnabledModels)) {
        return new Set(cachedPersonaState.opencodeEnabledModels.map((id) => String(id)));
      }
      if (Array.isArray(oc?.models)) {
        return new Set(oc.models.map((m) => String(m?.id || "")).filter(Boolean));
      }
      return new Set();
    };

    const commitEnabledModels = async (nextIds, apiBody) => {
      if (saveInFlight) return;
      saveInFlight = true;
      const prevProviders = cachedProvidersState;
      const prevPersona = cachedPersonaState;
      const allModels = getAllOpencodeModels();
      const nextSet = new Set(nextIds.map((id) => String(id)));
      const nextTickedModels = allModels.filter((m) => nextSet.has(String(m.id)));
      const nextEnabledArr = nextTickedModels.map((m) => String(m.id));
      const fallbackEnabledArr = nextEnabledArr.length > 0 || allModels.length === 0
        ? nextEnabledArr
        : [...nextSet];

      top5Btn.disabled = true;
      clearBtn.disabled = true;
      cachedProvidersState = {
        ...(cachedProvidersState || {}),
        opencode: {
          ...(cachedProvidersState?.opencode || {}),
          enabledModels: fallbackEnabledArr,
          allModels,
          models: nextTickedModels,
          catalog: nextTickedModels,
          freeModelsEnabled: fallbackEnabledArr.length > 0,
        },
      };
      if (cachedPersonaState && typeof cachedPersonaState === "object") {
        cachedPersonaState = {
          ...cachedPersonaState,
          opencodeEnabledModels: fallbackEnabledArr,
          opencodeAllModels: allModels,
          opencodeModels: nextTickedModels,
          opencodeFreeModelsEnabled: fallbackEnabledArr.length > 0,
        };
      }
      syncCardUi();
      enhanceOpenModelDropdown(true);
      void orchestratorModelRolesPatch?.syncSwarmPersonaCustomModels?.(
        cachedPersonaState,
        cachedProvidersState,
        { bypassBackoff: true }
      );
      try {
        const res = await personaApiFetch("/_agy/providers/opencode/enabled-models", {
          method: "POST",
          body: apiBody,
        });
        if (res && typeof res === "object" && res.opencode) {
          cachedProvidersState = {
            ...cachedProvidersState,
            ...res,
            opencode: {
              ...(cachedProvidersState?.opencode || {}),
              ...res.opencode,
            },
          };
          if (cachedPersonaState && typeof cachedPersonaState === "object") {
            const ocRes = cachedProvidersState.opencode;
            cachedPersonaState = {
              ...cachedPersonaState,
              opencodeEnabledModels: Array.isArray(ocRes.enabledModels) ? ocRes.enabledModels : fallbackEnabledArr,
              opencodeAllModels: Array.isArray(ocRes.allModels) ? ocRes.allModels : allModels,
              opencodeModels: Array.isArray(ocRes.models) ? ocRes.models : nextTickedModels,
            };
          }
        }
        syncCardUi();
        enhanceOpenModelDropdown(true);
        enhanceOpenUsagePopup();
        void orchestratorModelRolesPatch?.syncSwarmPersonaCustomModels?.(
          cachedPersonaState,
          cachedProvidersState,
          { bypassBackoff: true }
        );
      } catch {
        cachedProvidersState = prevProviders;
        cachedPersonaState = prevPersona;
        syncCardUi();
        enhanceOpenModelDropdown(true);
      } finally {
        saveInFlight = false;
        top5Btn.disabled = false;
        clearBtn.disabled = false;
      }
    };

    const syncCardUi = () => {
      const allModels = getAllOpencodeModels();
      const enabledSet = getEnabledModelSet();
      const tickedCount = allModels.filter((m) => enabledSet.has(String(m.id))).length;
      const hasAny = tickedCount > 0;
      statusPill.textContent = allModels.length > 0 ? `${tickedCount}/${allModels.length} on` : `${tickedCount} on`;
      statusPill.setAttribute("data-enabled", hasAny ? "true" : "false");
      summary.textContent = allModels.length > 0
        ? "Tick models to show in the model picker and Kali sub-model picker (sorted smartest to weakest)."
        : "No OpenCode models loaded yet.";

      const q = filterQuery.trim().toLowerCase();
      checklistEl.innerHTML = "";
      let shown = 0;
      for (const m of allModels) {
        const idStr = String(m.id);
        const nameStr = String(m.name || m.label || humanizeModelId("opencode", idStr));
        const tierStr = String(m.tierLabel || "").trim();
        const hay = `${nameStr} ${idStr} ${tierStr}`.toLowerCase();
        if (q && !hay.includes(q)) continue;
        shown += 1;

        const item = document.createElement("label");
        item.className = "agy-opencode-model-row";
        item.setAttribute("data-agy-opencode-model-row", idStr);
        const isChecked = enabledSet.has(idStr);
        item.setAttribute("data-checked", isChecked ? "true" : "false");

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "agy-opencode-model-check";
        cb.setAttribute("data-agy-opencode-model-check", idStr);
        cb.setAttribute("aria-label", nameStr);
        cb.checked = isChecked;
        cb.addEventListener("change", async () => {
          const nextChecked = Boolean(cb.checked);
          const nextSet = getEnabledModelSet();
          if (nextChecked) nextSet.add(idStr);
          else nextSet.delete(idStr);
          await commitEnabledModels([...nextSet], { modelId: idStr, enabled: nextChecked });
        });

        const iconWrap = document.createElement("span");
        iconWrap.className = "agy-opencode-model-icon";
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.innerHTML = uniqueLogoSvg(
          typeof pickModelLogoSvg === "function"
            ? pickModelLogoSvg("opencode", idStr, OPENCODE_LOGO_SVG)
            : OPENCODE_LOGO_SVG
        );

        const nameEl = document.createElement("span");
        nameEl.className = "agy-opencode-model-name";
        nameEl.textContent = nameStr;

        item.appendChild(cb);
        item.appendChild(iconWrap);
        item.appendChild(nameEl);

        if (tierStr) {
          const tierEl = document.createElement("span");
          tierEl.className = "agy-opencode-tier-badge";
          tierEl.setAttribute("data-tier", tierStr.toUpperCase());
          tierEl.textContent = tierStr.toUpperCase();
          item.appendChild(tierEl);
        }

        const ctxText = formatContextWindow(m.contextWindow || m.contextLength || m.maxContext);
        if (ctxText) {
          const ctxEl = document.createElement("span");
          ctxEl.className = "agy-opencode-ctx";
          ctxEl.textContent = ctxText;
          item.appendChild(ctxEl);
        }

        checklistEl.appendChild(item);
      }
      if (shown === 0 && allModels.length > 0) {
        const empty = document.createElement("div");
        empty.className = "agy-opencode-empty";
        empty.textContent = "No matching OpenCode models.";
        checklistEl.appendChild(empty);
      }
    };

    filterInput.addEventListener("input", () => {
      filterQuery = String(filterInput.value || "");
      syncCardUi();
    });

    top5Btn.addEventListener("click", async () => {
      const top5 = getAllOpencodeModels()
        .slice(0, 5)
        .map((m) => String(m.id));
      await commitEnabledModels(top5, { enabledModels: top5 });
    });

    clearBtn.addEventListener("click", async () => {
      await commitEnabledModels([], { enabledModels: [] });
    });

    syncCardUi();
    void ensureProvidersStateLoaded().then(() => {
      syncCardUi();
    });
    return card;
  }

  const SYSTEM_PROMPT_PROVIDERS = [
    { id: "gemini", label: "Gemini" },
    { id: "claude", label: "Claude" },
    { id: "minimax", label: "MiniMax" },
    { id: "kali", label: "Kali" },
  ];
  let cachedSystemPromptsState = null;
  let activeSystemPromptProvider = "gemini";
  let systemPromptsInFlight = null;
  let systemPromptsError = "";
  let systemPromptDiffState = new Map();

  function getSystemPromptProviderDiffMap(providerId) {
    let map = systemPromptDiffState.get(providerId);
    if (!map) {
      map = new Map();
      systemPromptDiffState.set(providerId, map);
    }
    return map;
  }

  function calcSystemPromptEditorRows(text) {
    const raw = String(text || "");
    const byBreaks = raw.split("\n").length;
    const byWrap = Math.ceil((raw.length || 1) / 88);
    return Math.min(8, Math.max(1, byBreaks, byWrap));
  }

  function getSystemPromptDiffMark(kind) {
    if (kind === "added") return "+";
    if (kind === "removed" || kind === "disabled") return "-";
    if (kind === "modified") return "~";
    return " ";
  }

  function syncSystemPromptDiffState(providerId, entry) {
    const diffMap = getSystemPromptProviderDiffMap(providerId);
    const validKeys = new Set();

    for (const line of entry.effectiveLines) {
      const idx = Number(line.index);
      validKeys.add(idx);
      const builtin = String(line.builtin ?? "");
      const isDisabled = Boolean(line.disabled);
      const isModified = Boolean(line.modified) && !isDisabled;
      const serverNext = isDisabled ? "" : String(line.effective ?? builtin);
      const existing = diffMap.get(idx);

      // Keep unsaved local drafts intact across re-renders until saved or reverted.
      if (existing && existing.dirty) {
        const draftKind = isDisabled
          ? "removed"
          : existing.next !== builtin
            ? "modified"
            : "modified";
        diffMap.set(idx, {
          base: builtin,
          next: existing.next,
          kind: draftKind,
          dirty: true,
        });
        continue;
      }

      if (isDisabled) {
        diffMap.set(idx, { base: builtin, next: "", kind: "removed", dirty: false });
      } else if (isModified || serverNext !== builtin) {
        diffMap.set(idx, { base: builtin, next: serverNext, kind: "modified", dirty: false });
      } else {
        diffMap.delete(idx);
      }
    }

    for (const app of entry.appended) {
      const appId = String(app?.id || "");
      if (!appId) continue;
      validKeys.add(appId);
      const appText = String(app?.text ?? "");
      const isDisabled = Boolean(app?.disabled);
      const existing = diffMap.get(appId);

      if (existing && existing.dirty) {
        diffMap.set(appId, {
          base: "",
          next: existing.next,
          kind: isDisabled ? "disabled" : "added",
          dirty: true,
        });
        continue;
      }

      diffMap.set(appId, {
        base: "",
        next: appText,
        kind: isDisabled ? "disabled" : "added",
        dirty: false,
      });
    }

    for (const key of Array.from(diffMap.keys())) {
      if (!validKeys.has(key)) {
        diffMap.delete(key);
      }
    }
    return diffMap;
  }

  function summarizeSystemPromptDiff(diffMap) {
    let added = 0;
    let removed = 0;
    let modified = 0;
    let dirty = 0;
    if (!diffMap) return { added, removed, modified, dirty };
    for (const item of diffMap.values()) {
      if (!item) continue;
      if (item.kind === "added") added += 1;
      else if (item.kind === "removed" || item.kind === "disabled") removed += 1;
      else if (item.kind === "modified") modified += 1;
      if (item.dirty) dirty += 1;
    }
    return { added, removed, modified, dirty };
  }

  function normalizeSystemPromptsResponse(res) {
    if (!res || typeof res !== "object") return null;
    const providers = res.providers && typeof res.providers === "object" ? res.providers : res;
    if (!providers || typeof providers !== "object") return null;
    return { providers };
  }

  async function fetchSystemPromptsState(force = false) {
    if (!force && cachedSystemPromptsState) return cachedSystemPromptsState;
    if (systemPromptsInFlight) return systemPromptsInFlight;
    systemPromptsInFlight = (async () => {
      try {
        const res = await personaApiFetch("/_agy/system-prompts");
        const norm = normalizeSystemPromptsResponse(res);
        if (norm) {
          cachedSystemPromptsState = norm;
          systemPromptsError = "";
        }
        return cachedSystemPromptsState;
      } catch (err) {
        systemPromptsError = err?.message || "Failed to load system prompts";
        return cachedSystemPromptsState;
      } finally {
        systemPromptsInFlight = null;
      }
    })();
    return systemPromptsInFlight;
  }

  async function postSystemPromptAction(payload) {
    const res = await personaApiFetch("/_agy/system-prompts", {
      method: "POST",
      body: payload,
    });
    if (res && res.ok === false) {
      throw new Error(res.error || "System prompt update failed");
    }
    const norm = normalizeSystemPromptsResponse(res);
    if (norm) {
      cachedSystemPromptsState = norm;
      systemPromptsError = "";
    } else {
      await fetchSystemPromptsState(true);
    }
    return cachedSystemPromptsState;
  }

  function buildSystemPromptsCard() {
    const card = document.createElement("div");
    card.className = "agy-card agy-sysprompt-card";
    card.setAttribute("data-agy-sysprompt-card", "1");

    const head = document.createElement("div");
    head.className = "agy-sysprompt-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "agy-sysprompt-title-wrap";
    const title = document.createElement("div");
    title.className = "agy-sysprompt-title";
    title.textContent = "System Prompts";
    const sub = document.createElement("span");
    sub.className = "agy-sysprompt-sub";
    sub.textContent = "Inspect and override built-in system prompt lines per provider";
    titleWrap.appendChild(title);
    titleWrap.appendChild(sub);

    const headRight = document.createElement("div");
    headRight.className = "agy-sysprompt-head-right";

    const syncBadge = document.createElement("div");
    syncBadge.className = "agy-sysprompt-sync-badge";
    syncBadge.setAttribute("data-agy-sysprompt-sync", "1");

    const diffSummaryEl = document.createElement("div");
    diffSummaryEl.className = "agy-sysprompt-diff-summary";
    diffSummaryEl.setAttribute("data-agy-sysprompt-diff-summary", "1");

    headRight.appendChild(syncBadge);
    headRight.appendChild(diffSummaryEl);
    head.appendChild(titleWrap);
    head.appendChild(headRight);
    card.appendChild(head);

    const tabsEl = document.createElement("div");
    tabsEl.className = "agy-sysprompt-tabs";
    tabsEl.setAttribute("role", "tablist");
    card.appendChild(tabsEl);

    const toolbar = document.createElement("div");
    toolbar.className = "agy-sysprompt-toolbar";
    card.appendChild(toolbar);

    // Keep toolbar controls mounted across renders so the search input never loses focus.
    const leftTools = document.createElement("div");
    leftTools.className = "agy-sysprompt-toolbar-group";

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-primary";
    addBtn.setAttribute("data-agy-sysprompt-action", "add-line");
    addBtn.textContent = "+ Add Line";

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "agy-sysprompt-btn";
    refreshBtn.textContent = "Refresh";

    leftTools.appendChild(addBtn);
    leftTools.appendChild(refreshBtn);

    const searchWrap = document.createElement("div");
    searchWrap.className = "agy-sysprompt-search-wrap";

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "agy-sysprompt-search";
    searchInput.setAttribute("data-agy-sysprompt-search", "1");
    searchInput.placeholder = "Filter lines...";
    searchInput.setAttribute("aria-label", "Filter system prompt lines");

    const searchCountEl = document.createElement("span");
    searchCountEl.className = "agy-sysprompt-search-count";
    searchCountEl.textContent = "0/0";

    const searchClearBtn = document.createElement("button");
    searchClearBtn.type = "button";
    searchClearBtn.className = "agy-sysprompt-search-clear";
    searchClearBtn.textContent = "Clear";
    searchClearBtn.hidden = true;

    searchWrap.appendChild(searchInput);
    searchWrap.appendChild(searchCountEl);
    searchWrap.appendChild(searchClearBtn);

    const rightTools = document.createElement("div");
    rightTools.className = "agy-sysprompt-toolbar-group";

    const resetProviderBtn = document.createElement("button");
    resetProviderBtn.type = "button";
    resetProviderBtn.className = "agy-sysprompt-btn";
    resetProviderBtn.setAttribute("data-agy-sysprompt-action", "reset-provider");
    resetProviderBtn.textContent = "Reset Provider to Default";

    const resetAllBtn = document.createElement("button");
    resetAllBtn.type = "button";
    resetAllBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-danger";
    resetAllBtn.setAttribute("data-agy-sysprompt-action", "reset-all");
    resetAllBtn.textContent = "Reset All";

    rightTools.appendChild(resetProviderBtn);
    rightTools.appendChild(resetAllBtn);

    toolbar.appendChild(leftTools);
    toolbar.appendChild(searchWrap);
    toolbar.appendChild(rightTools);

    const addComposer = document.createElement("div");
    addComposer.className = "agy-sysprompt-add-composer";
    addComposer.hidden = true;
    card.appendChild(addComposer);

    const statusBar = document.createElement("div");
    statusBar.className = "agy-sysprompt-status-bar";
    statusBar.hidden = true;
    card.appendChild(statusBar);

    const listEl = document.createElement("div");
    listEl.className = "agy-sysprompt-list";
    card.appendChild(listEl);

    let addOpen = false;
    let busy = false;
    let feedbackText = "";
    let feedbackIsError = false;
    let searchQuery = "";
    let editingKey = null;
    let rowLookup = new Map();
    let noMatchEl = null;

    const setFeedback = (text, isErr = false) => {
      feedbackText = String(text || "");
      feedbackIsError = Boolean(isErr);
      statusBar.hidden = !feedbackText;
      statusBar.textContent = feedbackText;
      statusBar.setAttribute("data-error", feedbackIsError ? "1" : "0");
    };

    const getProviderEntry = (providerId) => {
      const entry = cachedSystemPromptsState?.providers?.[providerId];
      if (!entry || typeof entry !== "object") {
        return {
          provider: providerId,
          builtinLines: [],
          builtinHash: "",
          updatedAt: "",
          overrides: [],
          appended: [],
          effectiveLines: [],
          resolvedLines: [],
          overrideCount: 0,
        };
      }
      const builtinLines = Array.isArray(entry.builtinLines) ? entry.builtinLines : [];
      const overrides = Array.isArray(entry.overrides) ? entry.overrides : [];
      const appended = Array.isArray(entry.appended) ? entry.appended : [];
      const effectiveLines = Array.isArray(entry.effectiveLines)
        ? entry.effectiveLines
        : builtinLines.map((line, index) => {
            const ov = overrides.find((o) => Number(o?.lineIndex) === index) || null;
            const disabled = Boolean(ov?.disabled);
            const modified = Boolean(ov && !disabled && ov.replacement !== undefined && ov.replacement !== null);
            return {
              index,
              builtin: line,
              effective: disabled ? "" : modified ? String(ov.replacement) : line,
              modified,
              disabled,
              overrideId: ov?.id || "",
            };
          });
      const overrideCount =
        typeof entry.overrideCount === "number"
          ? entry.overrideCount
          : overrides.length + appended.length;
      return {
        provider: providerId,
        builtinLines,
        builtinHash: String(entry.builtinHash || ""),
        updatedAt: String(entry.updatedAt || ""),
        overrides,
        appended,
        effectiveLines,
        resolvedLines: Array.isArray(entry.resolvedLines) ? entry.resolvedLines : [],
        overrideCount,
      };
    };

    const updateDiffSummary = () => {
      const diffMap = getSystemPromptProviderDiffMap(activeSystemPromptProvider);
      const summary = summarizeSystemPromptDiff(diffMap);
      const parts = [
        `${summary.added} added`,
        `${summary.removed} removed`,
        `${summary.modified} modified`,
      ];
      diffSummaryEl.textContent =
        summary.dirty > 0 ? `${parts.join(", ")} | ${summary.dirty} unsaved` : parts.join(", ");
      diffSummaryEl.setAttribute("data-has-diff", summary.added + summary.removed + summary.modified > 0 ? "1" : "0");
      diffSummaryEl.setAttribute("data-dirty", summary.dirty > 0 ? "1" : "0");
    };

    const applySearchFilter = () => {
      const q = searchQuery.trim().toLowerCase();
      let visibleCount = 0;
      const totalCount = rowLookup.size;
      for (const item of rowLookup.values()) {
        const matched =
          !q ||
          item.builtin.toLowerCase().includes(q) ||
          item.effective.toLowerCase().includes(q) ||
          item.currentText.toLowerCase().includes(q);
        item.rowEl.hidden = !matched;
        if (matched) visibleCount += 1;
      }
      searchCountEl.textContent = `${visibleCount}/${totalCount}`;
      searchClearBtn.hidden = !searchQuery;
      if (noMatchEl) {
        noMatchEl.hidden = !(totalCount > 0 && visibleCount === 0);
      }
    };

    const syncRowVisual = (item, diffEntry) => {
      const isDirty = Boolean(diffEntry?.dirty);
      const diffKind = diffEntry ? diffEntry.kind : "none";
      const displayKind = diffKind === "disabled" ? "removed" : diffKind;
      item.rowEl.setAttribute("data-diff", displayKind);
      item.rowEl.setAttribute("data-dirty", isDirty ? "1" : "0");
      item.diffMarkEl.setAttribute("data-diff", displayKind);
      item.diffMarkEl.textContent = getSystemPromptDiffMark(diffKind);
      item.dirtyEl.hidden = !isDirty;
      item.codeEl.textContent = item.currentText || "(empty line)";
      if (item.revertBtn) {
        item.revertBtn.disabled =
          busy || (item.kind === "builtin" && item.statusKey === "default" && !isDirty);
      }
    };

    const closeInlineEditor = (discardDraft = false) => {
      if (!editingKey) return;
      const item = rowLookup.get(editingKey);
      editingKey = null;
      if (!item) return;
      const existingEditor = item.rowEl.querySelector(".agy-sysprompt-inline-editor");
      if (existingEditor) existingEditor.remove();
      item.rowEl.setAttribute("data-editing", "0");

      if (discardDraft) {
        const diffMap = getSystemPromptProviderDiffMap(activeSystemPromptProvider);
        if (item.kind === "builtin") {
          item.currentText = item.disabled ? item.builtin : item.effective;
          if (item.disabled) {
            diffMap.set(item.index, { base: item.builtin, next: "", kind: "removed", dirty: false });
          } else if (item.modified || item.effective !== item.builtin) {
            diffMap.set(item.index, {
              base: item.builtin,
              next: item.effective,
              kind: "modified",
              dirty: false,
            });
          } else {
            diffMap.delete(item.index);
          }
          syncRowVisual(item, diffMap.get(item.index) || null);
        } else {
          item.currentText = item.effective;
          const cleanEntry = {
            base: "",
            next: item.effective,
            kind: item.disabled ? "disabled" : "added",
            dirty: false,
          };
          diffMap.set(item.id, cleanEntry);
          syncRowVisual(item, cleanEntry);
        }
        updateDiffSummary();
      }
    };

    const openInlineEditor = (rowKey) => {
      if (busy) return;
      if (editingKey === rowKey) return;
      closeInlineEditor(false);
      const item = rowLookup.get(rowKey);
      if (!item) return;
      editingKey = rowKey;
      item.rowEl.setAttribute("data-editing", "1");

      const editorWrap = document.createElement("div");
      editorWrap.className = "agy-sysprompt-inline-editor";

      const textarea = document.createElement("textarea");
      textarea.className = "agy-sysprompt-input";
      textarea.rows = calcSystemPromptEditorRows(item.currentText);
      textarea.value = item.currentText;
      textarea.placeholder =
        item.kind === "builtin" ? "Edit system prompt line..." : "Edit appended prompt line...";
      textarea.disabled = busy;

      const actionsRow = document.createElement("div");
      actionsRow.className = "agy-sysprompt-inline-actions";

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-primary";
      saveBtn.setAttribute("data-row-action", "save");
      saveBtn.textContent = "Save";
      saveBtn.disabled = busy;

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "agy-sysprompt-btn";
      cancelBtn.setAttribute("data-row-action", "cancel");
      cancelBtn.textContent = "Cancel";

      const revertBtn = document.createElement("button");
      revertBtn.type = "button";
      revertBtn.className =
        item.kind === "appended"
          ? "agy-sysprompt-btn agy-sysprompt-btn-danger"
          : "agy-sysprompt-btn";
      revertBtn.setAttribute("data-row-action", "revert");
      revertBtn.textContent = item.kind === "appended" ? "Remove" : "Revert";
      const diffMap = getSystemPromptProviderDiffMap(activeSystemPromptProvider);
      const diffEntry = diffMap.get(item.kind === "builtin" ? item.index : item.id);
      revertBtn.disabled =
        busy || (item.kind === "builtin" && item.statusKey === "default" && !diffEntry?.dirty);

      const hint = document.createElement("span");
      hint.className = "agy-sysprompt-editor-hint";
      hint.textContent = "Ctrl+Enter to save, Esc to close";

      actionsRow.appendChild(saveBtn);
      actionsRow.appendChild(cancelBtn);
      actionsRow.appendChild(revertBtn);
      actionsRow.appendChild(hint);

      editorWrap.appendChild(textarea);
      editorWrap.appendChild(actionsRow);
      item.rowEl.appendChild(editorWrap);
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    };

    const runAction = async (payload, okMsg, onSuccess = null) => {
      if (busy) return;
      busy = true;
      setFeedback("Saving...", false);
      try {
        await postSystemPromptAction(payload);
        if (typeof onSuccess === "function") onSuccess();
        setFeedback(okMsg || "Saved", false);
      } catch (err) {
        setFeedback(err?.message || "Failed to update system prompt", true);
      } finally {
        busy = false;
        renderCard();
      }
    };

    const renderAddComposer = () => {
      addComposer.innerHTML = "";
      addComposer.hidden = !addOpen;
      if (!addOpen) return;

      const input = document.createElement("textarea");
      input.className = "agy-sysprompt-input";
      input.rows = 2;
      input.placeholder = `Append a new custom line to ${activeSystemPromptProvider} system prompt...`;
      input.setAttribute("data-agy-sysprompt-append-input", "1");

      const btnRow = document.createElement("div");
      btnRow.className = "agy-sysprompt-add-actions";

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-primary";
      saveBtn.textContent = "Append Line";
      saveBtn.disabled = busy;
      saveBtn.addEventListener("click", () => {
        const text = input.value;
        if (!text.trim()) {
          setFeedback("Enter a non-empty line to append.", true);
          return;
        }
        addOpen = false;
        void runAction(
          { action: "appendLine", provider: activeSystemPromptProvider, text },
          "Appended custom line"
        );
      });

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "agy-sysprompt-btn";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", () => {
        addOpen = false;
        addBtn.textContent = "+ Add Line";
        renderAddComposer();
      });

      input.addEventListener("keydown", (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
          ev.preventDefault();
          saveBtn.click();
        }
      });

      btnRow.appendChild(saveBtn);
      btnRow.appendChild(cancelBtn);
      addComposer.appendChild(input);
      addComposer.appendChild(btnRow);
    };

    addBtn.addEventListener("click", () => {
      addOpen = !addOpen;
      renderAddComposer();
      addBtn.textContent = addOpen ? "Close Composer" : "+ Add Line";
    });

    refreshBtn.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      setFeedback("Refreshing...", false);
      await fetchSystemPromptsState(true);
      busy = false;
      setFeedback(systemPromptsError || "", Boolean(systemPromptsError));
      renderCard();
    });

    resetProviderBtn.addEventListener("click", () => {
      const prov = activeSystemPromptProvider;
      void runAction(
        { action: "resetProvider", provider: prov },
        `Reset ${prov} to built-in defaults`,
        () => {
          getSystemPromptProviderDiffMap(prov).clear();
          editingKey = null;
        }
      );
    });

    resetAllBtn.addEventListener("click", () => {
      void runAction(
        { action: "resetAll" },
        "Reset all providers to built-in defaults",
        () => {
          systemPromptDiffState.clear();
          editingKey = null;
        }
      );
    });

    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      applySearchFilter();
    });

    searchInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && searchQuery) {
        ev.preventDefault();
        searchQuery = "";
        searchInput.value = "";
        applySearchFilter();
      }
    });

    searchClearBtn.addEventListener("click", () => {
      searchQuery = "";
      searchInput.value = "";
      applySearchFilter();
      searchInput.focus();
    });

    const saveRowItem = (item) => {
      if (!item || busy) return;
      const editorTextarea = item.rowEl.querySelector(".agy-sysprompt-inline-editor .agy-sysprompt-input");
      const nextText = editorTextarea ? editorTextarea.value : item.currentText;
      const prov = activeSystemPromptProvider;
      const diffMap = getSystemPromptProviderDiffMap(prov);

      if (item.kind === "builtin") {
        void runAction(
          {
            action: "setLine",
            provider: prov,
            lineIndex: item.index,
            text: nextText,
          },
          `Saved line #${item.index + 1}`,
          () => {
            diffMap.delete(item.index);
            editingKey = null;
          }
        );
        return;
      }

      void runAction(
        {
          action: "appendLine",
          provider: prov,
          id: item.id,
          text: nextText,
          disabled: item.disabled,
        },
        `Saved appended line A${item.appIndex + 1}`,
        () => {
          const existing = diffMap.get(item.id);
          if (existing) existing.dirty = false;
          editingKey = null;
        }
      );
    };

    // Single delegated listener handles all row interactions without per-row closures.
    listEl.addEventListener("input", (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLTextAreaElement)) return;
      if (!target.classList.contains("agy-sysprompt-input")) return;
      const rowEl = target.closest(".agy-sysprompt-row");
      const rowKey = rowEl?.getAttribute("data-row-key");
      const item = rowKey ? rowLookup.get(rowKey) : null;
      if (!item) return;

      target.rows = calcSystemPromptEditorRows(target.value);
      item.currentText = target.value;
      const diffMap = getSystemPromptProviderDiffMap(activeSystemPromptProvider);

      if (item.kind === "builtin") {
        const baseText = item.disabled ? item.builtin : item.effective;
        const isDirty = target.value !== baseText;
        if (!isDirty && item.statusKey === "default") {
          diffMap.delete(item.index);
        } else {
          const kind = item.disabled && !isDirty ? "removed" : "modified";
          diffMap.set(item.index, {
            base: item.builtin,
            next: target.value,
            kind,
            dirty: isDirty,
          });
        }
        syncRowVisual(item, diffMap.get(item.index) || null);
      } else {
        const isDirty = target.value !== item.effective;
        const nextEntry = {
          base: "",
          next: target.value,
          kind: item.disabled ? "disabled" : "added",
          dirty: isDirty,
        };
        diffMap.set(item.id, nextEntry);
        syncRowVisual(item, nextEntry);
      }

      const inlineRevertBtn = rowEl.querySelector('.agy-sysprompt-inline-editor [data-row-action="revert"]');
      if (inlineRevertBtn) {
        const d = diffMap.get(item.kind === "builtin" ? item.index : item.id);
        inlineRevertBtn.disabled =
          busy || (item.kind === "builtin" && item.statusKey === "default" && !d?.dirty);
      }
      updateDiffSummary();
    });

    listEl.addEventListener("click", (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;

      const actionEl = target.closest("[data-row-action]");
      if (actionEl) {
        ev.stopPropagation();
        const rowEl = actionEl.closest(".agy-sysprompt-row");
        const rowKey = rowEl?.getAttribute("data-row-key");
        const item = rowKey ? rowLookup.get(rowKey) : null;
        if (!item) return;
        const action = actionEl.getAttribute("data-row-action");
        const prov = activeSystemPromptProvider;
        const diffMap = getSystemPromptProviderDiffMap(prov);

        if (action === "save") {
          saveRowItem(item);
          return;
        }
        if (action === "cancel") {
          closeInlineEditor(true);
          return;
        }
        if (action === "toggle") {
          if (item.kind === "builtin") {
            void runAction(
              {
                action: "disableLine",
                provider: prov,
                lineIndex: item.index,
                disabled: !item.disabled,
              },
              item.disabled ? `Enabled line #${item.index + 1}` : `Disabled line #${item.index + 1}`,
              () => {
                const existing = diffMap.get(item.index);
                if (existing) existing.dirty = false;
              }
            );
          } else {
            void runAction(
              {
                action: "appendLine",
                provider: prov,
                id: item.id,
                text: item.currentText,
                disabled: !item.disabled,
              },
              item.disabled
                ? `Enabled appended line A${item.appIndex + 1}`
                : `Disabled appended line A${item.appIndex + 1}`,
              () => {
                const existing = diffMap.get(item.id);
                if (existing) existing.dirty = false;
              }
            );
          }
          return;
        }
        if (action === "revert") {
          if (item.kind === "builtin") {
            if (item.statusKey === "default") {
              diffMap.delete(item.index);
              if (editingKey === rowKey) {
                closeInlineEditor(true);
              } else {
                item.currentText = item.builtin;
                syncRowVisual(item, null);
                updateDiffSummary();
              }
              setFeedback(`Reverted unsaved edit on line #${item.index + 1}`, false);
              return;
            }
            void runAction(
              {
                action: "resetLine",
                provider: prov,
                lineIndex: item.index,
              },
              `Reverted line #${item.index + 1} to default`,
              () => {
                diffMap.delete(item.index);
                if (editingKey === rowKey) editingKey = null;
              }
            );
            return;
          }
          void runAction(
            {
              action: "removeAppended",
              provider: prov,
              id: item.id,
            },
            `Removed appended line A${item.appIndex + 1}`,
            () => {
              diffMap.delete(item.id);
              if (editingKey === rowKey) editingKey = null;
            }
          );
          return;
        }
        return;
      }

      if (target.closest(".agy-sysprompt-inline-editor")) return;
      const rowEl = target.closest(".agy-sysprompt-row");
      if (!rowEl) return;
      const rowKey = rowEl.getAttribute("data-row-key");
      if (!rowKey) return;
      if (editingKey === rowKey) {
        closeInlineEditor(false);
      } else {
        openInlineEditor(rowKey);
      }
    });

    listEl.addEventListener("keydown", (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;

      if (target.classList.contains("agy-sysprompt-input") && target.closest(".agy-sysprompt-inline-editor")) {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
          ev.preventDefault();
          const rowEl = target.closest(".agy-sysprompt-row");
          const rowKey = rowEl?.getAttribute("data-row-key");
          const item = rowKey ? rowLookup.get(rowKey) : null;
          if (item) saveRowItem(item);
          return;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          closeInlineEditor(false);
          return;
        }
        return;
      }

      if (target.classList.contains("agy-sysprompt-code") && (ev.key === "Enter" || ev.key === " ")) {
        ev.preventDefault();
        const rowEl = target.closest(".agy-sysprompt-row");
        const rowKey = rowEl?.getAttribute("data-row-key");
        if (rowKey) openInlineEditor(rowKey);
      }
    });

    const renderCard = () => {
      const entry = getProviderEntry(activeSystemPromptProvider);
      const diffMap = syncSystemPromptDiffState(activeSystemPromptProvider, entry);
      const shortHash = entry.builtinHash ? entry.builtinHash.slice(0, 8) : "unseen";
      const customCount = entry.overrideCount;

      syncBadge.innerHTML = "";
      const dot = document.createElement("span");
      dot.className = "agy-sysprompt-sync-dot";
      dot.setAttribute("data-synced", entry.builtinHash ? "1" : "0");
      const labelSpan = document.createElement("span");
      labelSpan.textContent = `Auto-sync built-in defaults | ${shortHash} | ${customCount} custom`;
      syncBadge.appendChild(dot);
      syncBadge.appendChild(labelSpan);

      updateDiffSummary();

      tabsEl.innerHTML = "";
      for (const prov of SYSTEM_PROMPT_PROVIDERS) {
        const pEntry = getProviderEntry(prov.id);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "agy-sysprompt-tab";
        btn.setAttribute("role", "tab");
        btn.setAttribute("data-provider", prov.id);
        const isActive = activeSystemPromptProvider === prov.id;
        btn.setAttribute("data-active", isActive ? "true" : "false");
        btn.setAttribute("aria-selected", isActive ? "true" : "false");

        const nameSpan = document.createElement("span");
        nameSpan.textContent = prov.label;
        btn.appendChild(nameSpan);

        if (pEntry.overrideCount > 0) {
          const badge = document.createElement("span");
          badge.className = "agy-sysprompt-tab-count";
          badge.textContent = String(pEntry.overrideCount);
          btn.appendChild(badge);
        }

        btn.addEventListener("click", () => {
          activeSystemPromptProvider = prov.id;
          addOpen = false;
          editingKey = null;
          setFeedback("", false);
          renderCard();
        });
        tabsEl.appendChild(btn);
      }

      addBtn.textContent = addOpen ? "Close Composer" : "+ Add Line";
      addBtn.disabled = busy;
      refreshBtn.disabled = busy;
      resetProviderBtn.disabled = busy || customCount === 0;
      const totalCustom = SYSTEM_PROMPT_PROVIDERS.reduce(
        (sum, p) => sum + getProviderEntry(p.id).overrideCount,
        0
      );
      resetAllBtn.disabled = busy || totalCustom === 0;

      renderAddComposer();

      const prevEditingKey = editingKey;
      editingKey = null;
      rowLookup = new Map();
      noMatchEl = null;
      listEl.innerHTML = "";

      if (!cachedSystemPromptsState && systemPromptsInFlight) {
        const loading = document.createElement("div");
        loading.className = "agy-sysprompt-empty";
        loading.textContent = "Loading system prompts...";
        listEl.appendChild(loading);
        searchCountEl.textContent = "0/0";
        return;
      }
      if (!cachedSystemPromptsState && systemPromptsError) {
        const errBox = document.createElement("div");
        errBox.className = "agy-sysprompt-empty";
        errBox.textContent = `Could not load system prompts: ${systemPromptsError}`;
        listEl.appendChild(errBox);
        searchCountEl.textContent = "0/0";
        return;
      }

      if (entry.effectiveLines.length === 0 && entry.appended.length === 0) {
        const empty = document.createElement("div");
        empty.className = "agy-sysprompt-empty";
        empty.textContent =
          "No built-in lines captured for this provider yet. Built-in defaults auto-sync on the first live request, or click Add Line to append custom instructions now.";
        listEl.appendChild(empty);
        searchCountEl.textContent = "0/0";
        return;
      }

      const frag = document.createDocumentFragment();

      for (const line of entry.effectiveLines) {
        const idx = Number(line.index);
        const rowKey = `b:${idx}`;
        const builtinText = String(line.builtin ?? "");
        const isDisabled = Boolean(line.disabled);
        const isModified = Boolean(line.modified) && !isDisabled;
        const statusKey = isDisabled ? "disabled" : isModified ? "modified" : "default";
        const statusLabel = isDisabled ? "Disabled" : isModified ? "Modified" : "Default";
        const effectiveText = isDisabled ? "" : String(line.effective ?? builtinText);
        const diffEntry = diffMap.get(idx) || null;
        const isDirty = Boolean(diffEntry?.dirty);
        // Show builtin text on disabled lines so the user can see what was removed.
        const currentText = isDirty
          ? String(diffEntry.next ?? "")
          : isDisabled
            ? builtinText
            : effectiveText;
        const diffKind = diffEntry ? diffEntry.kind : "none";
        const displayDiff = diffKind === "disabled" ? "removed" : diffKind;

        const row = document.createElement("div");
        row.className = "agy-sysprompt-row";
        row.setAttribute("data-row-kind", "builtin");
        row.setAttribute("data-row-key", rowKey);
        row.setAttribute("data-line-index", String(idx));
        row.setAttribute("data-status", statusKey);
        row.setAttribute("data-diff", displayDiff);
        row.setAttribute("data-dirty", isDirty ? "1" : "0");
        row.setAttribute("data-editing", "0");

        const main = document.createElement("div");
        main.className = "agy-sysprompt-row-main";

        const gutter = document.createElement("div");
        gutter.className = "agy-sysprompt-gutter agy-sysprompt-row-meta-left";

        const num = document.createElement("span");
        num.className = "agy-sysprompt-line-num";
        num.textContent = `#${idx + 1}`;

        const diffMark = document.createElement("span");
        diffMark.className = "agy-sysprompt-diff-mark";
        diffMark.setAttribute("data-diff", displayDiff);
        diffMark.textContent = getSystemPromptDiffMark(diffKind);

        gutter.appendChild(num);
        gutter.appendChild(diffMark);

        const codeEl = document.createElement("div");
        codeEl.className = "agy-sysprompt-code";
        codeEl.setAttribute("role", "button");
        codeEl.setAttribute("tabindex", "0");
        codeEl.title = "Click to edit line";
        codeEl.textContent = currentText || "(empty line)";

        const meta = document.createElement("div");
        meta.className = "agy-sysprompt-row-meta";

        const dirtyDot = document.createElement("span");
        dirtyDot.className = "agy-sysprompt-dirty-dot";
        dirtyDot.title = "Unsaved edit";
        dirtyDot.textContent = "*";
        dirtyDot.hidden = !isDirty;

        const pill = document.createElement("span");
        pill.className = "agy-sysprompt-pill";
        pill.setAttribute("data-status", statusKey);
        pill.textContent = statusLabel;

        const actions = document.createElement("div");
        actions.className = "agy-sysprompt-row-actions";

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-compact";
        toggleBtn.setAttribute("data-row-action", "toggle");
        toggleBtn.textContent = isDisabled ? "Enable" : "Remove";
        toggleBtn.title = isDisabled ? "Re-enable built-in line" : "Disable built-in line";
        toggleBtn.disabled = busy;

        const revertBtn = document.createElement("button");
        revertBtn.type = "button";
        revertBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-compact";
        revertBtn.setAttribute("data-row-action", "revert");
        revertBtn.textContent = "Revert";
        revertBtn.title = "Revert line to built-in default";
        revertBtn.disabled = busy || (statusKey === "default" && !isDirty);

        actions.appendChild(toggleBtn);
        actions.appendChild(revertBtn);
        meta.appendChild(dirtyDot);
        meta.appendChild(pill);
        meta.appendChild(actions);

        main.appendChild(gutter);
        main.appendChild(codeEl);
        main.appendChild(meta);
        row.appendChild(main);
        frag.appendChild(row);

        rowLookup.set(rowKey, {
          kind: "builtin",
          rowKey,
          index: idx,
          id: "",
          appIndex: -1,
          builtin: builtinText,
          effective: effectiveText,
          currentText,
          disabled: isDisabled,
          modified: isModified,
          statusKey,
          rowEl: row,
          codeEl,
          diffMarkEl: diffMark,
          dirtyEl: dirtyDot,
          pillEl: pill,
          toggleBtn,
          revertBtn,
        });
      }

      entry.appended.forEach((app, appIdx) => {
        const appId = String(app?.id || "");
        const rowKey = `a:${appId || appIdx}`;
        const isDisabled = Boolean(app?.disabled);
        const statusKey = isDisabled ? "disabled" : "appended";
        const statusLabel = isDisabled ? "Disabled" : "Appended";
        const appText = String(app?.text ?? "");
        const diffEntry = diffMap.get(appId) || {
          base: "",
          next: appText,
          kind: isDisabled ? "disabled" : "added",
          dirty: false,
        };
        const isDirty = Boolean(diffEntry.dirty);
        const currentText = isDirty ? String(diffEntry.next ?? "") : appText;
        const diffKind = diffEntry.kind;
        const displayDiff = diffKind === "disabled" ? "removed" : diffKind;

        const row = document.createElement("div");
        row.className = "agy-sysprompt-row";
        row.setAttribute("data-row-kind", "appended");
        row.setAttribute("data-row-key", rowKey);
        row.setAttribute("data-appended-id", appId);
        row.setAttribute("data-status", statusKey);
        row.setAttribute("data-diff", displayDiff);
        row.setAttribute("data-dirty", isDirty ? "1" : "0");
        row.setAttribute("data-editing", "0");

        const main = document.createElement("div");
        main.className = "agy-sysprompt-row-main";

        const gutter = document.createElement("div");
        gutter.className = "agy-sysprompt-gutter agy-sysprompt-row-meta-left";

        const num = document.createElement("span");
        num.className = "agy-sysprompt-line-num";
        num.textContent = `A${appIdx + 1}`;

        const diffMark = document.createElement("span");
        diffMark.className = "agy-sysprompt-diff-mark";
        diffMark.setAttribute("data-diff", displayDiff);
        diffMark.textContent = getSystemPromptDiffMark(diffKind);

        gutter.appendChild(num);
        gutter.appendChild(diffMark);

        const codeEl = document.createElement("div");
        codeEl.className = "agy-sysprompt-code";
        codeEl.setAttribute("role", "button");
        codeEl.setAttribute("tabindex", "0");
        codeEl.title = "Click to edit appended line";
        codeEl.textContent = currentText || "(empty line)";

        const meta = document.createElement("div");
        meta.className = "agy-sysprompt-row-meta";

        const dirtyDot = document.createElement("span");
        dirtyDot.className = "agy-sysprompt-dirty-dot";
        dirtyDot.title = "Unsaved edit";
        dirtyDot.textContent = "*";
        dirtyDot.hidden = !isDirty;

        const pill = document.createElement("span");
        pill.className = "agy-sysprompt-pill";
        pill.setAttribute("data-status", statusKey);
        pill.textContent = statusLabel;

        const actions = document.createElement("div");
        actions.className = "agy-sysprompt-row-actions";

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-compact";
        toggleBtn.setAttribute("data-row-action", "toggle");
        toggleBtn.textContent = isDisabled ? "Enable" : "Disable";
        toggleBtn.disabled = busy;

        const revertBtn = document.createElement("button");
        revertBtn.type = "button";
        revertBtn.className = "agy-sysprompt-btn agy-sysprompt-btn-compact agy-sysprompt-btn-danger";
        revertBtn.setAttribute("data-row-action", "revert");
        revertBtn.textContent = "Revert";
        revertBtn.title = "Remove appended line";
        revertBtn.disabled = busy;

        actions.appendChild(toggleBtn);
        actions.appendChild(revertBtn);
        meta.appendChild(dirtyDot);
        meta.appendChild(pill);
        meta.appendChild(actions);

        main.appendChild(gutter);
        main.appendChild(codeEl);
        main.appendChild(meta);
        row.appendChild(main);
        frag.appendChild(row);

        rowLookup.set(rowKey, {
          kind: "appended",
          rowKey,
          index: -1,
          id: appId,
          appIndex: appIdx,
          builtin: "",
          effective: appText,
          currentText,
          disabled: isDisabled,
          modified: false,
          statusKey,
          rowEl: row,
          codeEl,
          diffMarkEl: diffMark,
          dirtyEl: dirtyDot,
          pillEl: pill,
          toggleBtn,
          revertBtn,
        });
      });

      noMatchEl = document.createElement("div");
      noMatchEl.className = "agy-sysprompt-empty agy-sysprompt-no-matches";
      noMatchEl.textContent = "No lines match the current filter.";
      noMatchEl.hidden = true;
      frag.appendChild(noMatchEl);

      listEl.appendChild(frag);
      applySearchFilter();

      if (prevEditingKey && rowLookup.has(prevEditingKey)) {
        openInlineEditor(prevEditingKey);
      }
    };

    renderCard();
    void fetchSystemPromptsState(!cachedSystemPromptsState).then(() => {
      renderCard();
    });
    return card;
  }

  let modsTabActive = false;
  let mmTabActive = false;
  function renderModsViewContent() {
    const view = document.getElementById(MODS_VIEW_ID);
    if (!view) return;
    view.innerHTML = "";
    view.appendChild(buildModsManagerContent());
    applyModsSearchFilter(modsSearchQuery, { fromInlineInput: true });
  }

  function renderMultiMonitorViewContent() {
    const view = document.getElementById(MM_VIEW_ID);
    if (!view) return;
    if (window.__agyMultiMonitorUi && typeof window.__agyMultiMonitorUi.renderInto === "function") {
      window.__agyMultiMonitorUi.renderInto(view);
      return;
    }
    view.textContent = "Multi-Monitor UI module is not loaded yet.";
  }

  function stampSettingsHost(el, kind) {
    if (!el) return;
    const host =
      kind === "panel"
        ? el
        : el.parentElement;
    if (host && typeof host.setAttribute === "function") {
      host.setAttribute("data-agy-settings-host", kind);
      if (kind === "panel" || kind === "view") {
        let cur = host.parentElement;
        for (let depth = 0; depth < 5 && cur; depth += 1) {
          if (cur === document.body || cur === document.documentElement) break;
          if (cur.getAttribute?.("role") === "dialog") break;
          if (typeof cur.setAttribute === "function") {
            cur.setAttribute("data-agy-settings-ancestor", "1");
          }
          cur = cur.parentElement;
        }
      }
    }
  }

  function clearSettingsViewHost() {
    if (accountsTabActive || modsTabActive || mmTabActive) return;
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
    for (const host of document.querySelectorAll('[data-agy-settings-host="view"]')) {
      host.removeAttribute?.("data-agy-settings-host");
    }
  }

  function showMultiMonitorView(navInfo) {
    hideAccountsView();
    hideModsView();
    removeModelsPersonaPanel();
    mmTabActive = true;
    const tabBtn = document.getElementById(SETTINGS_MM_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "true");
    if (!navInfo?.modalRow || !navInfo?.contentPane) return;
    let view = document.getElementById(MM_VIEW_ID);
    if (!view) {
      view = document.createElement("div");
      view.id = MM_VIEW_ID;
    }
    navInfo.contentPane.style.display = "none";
    navInfo.contentPane.dataset.agyHiddenByMm = "1";
    navInfo.contentPane.after(view);
    stampSettingsHost(view, "view");
    view.hidden = false;
    renderMultiMonitorViewContent();
  }

  function restoreHiddenSettingsContentPane(attrName) {
    for (const hidden of document.querySelectorAll(`[${attrName}='1']`)) {
      hidden.style.display = "";
      hidden.removeAttribute(attrName);
    }
    if (
      !accountsTabActive &&
      !modsTabActive &&
      !mmTabActive &&
      cachedSettingsNavInfo?.contentPane &&
      cachedSettingsNavInfo.contentPane.style?.display === "none"
    ) {
      cachedSettingsNavInfo.contentPane.style.display = "";
    }
  }

  function hideMultiMonitorView() {
    mmTabActive = false;
    const tabBtn = document.getElementById(SETTINGS_MM_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "false");
    const view = document.getElementById(MM_VIEW_ID);
    if (view) view.hidden = true;
    restoreHiddenSettingsContentPane("data-agy-hidden-by-mm");
    clearSettingsViewHost();
  }

  function showModsView(navInfo) {
    hideAccountsView();
    hideMultiMonitorView();
    removeModelsPersonaPanel();
    modsTabActive = true;
    const tabBtn = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "true");
    if (!navInfo?.modalRow || !navInfo?.contentPane) return;
    let view = document.getElementById(MODS_VIEW_ID);
    if (!view) {
      view = document.createElement("div");
      view.id = MODS_VIEW_ID;
    }
    navInfo.contentPane.style.display = "none";
    navInfo.contentPane.dataset.agyHiddenByMods = "1";
    navInfo.contentPane.after(view);
    stampSettingsHost(view, "view");
    view.hidden = false;
    renderModsViewContent();
  }

  function hideModsView() {
    modsTabActive = false;
    const tabBtn = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "false");
    const view = document.getElementById(MODS_VIEW_ID);
    if (view) view.hidden = true;
    restoreHiddenSettingsContentPane("data-agy-hidden-by-mods");
    clearSettingsViewHost();
  }

  function showAccountsView(navInfo) {
    hideModsView();
    hideMultiMonitorView();
    removeModelsPersonaPanel();
    accountsTabActive = true;
    const tabBtn = document.getElementById(SETTINGS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "true");

    if (!navInfo?.modalRow || !navInfo?.contentPane) {
      openSetupModal(false);
      return;
    }

    let view = document.getElementById(ACCOUNTS_VIEW_ID);
    if (!view) {
      view = document.createElement("div");
      view.id = ACCOUNTS_VIEW_ID;
    }
    if (navInfo.modalRow?.style) {
      navInfo.modalRow.style.minHeight = "0";
    }
    navInfo.contentPane.style.display = "none";
    navInfo.contentPane.dataset.agyHiddenByAccounts = "1";
    navInfo.contentPane.after(view);
    stampSettingsHost(view, "view");
    view.hidden = false;
    renderAccountsViewContent();
  }

  function hideAccountsView() {
    accountsTabActive = false;
    const tabBtn = document.getElementById(SETTINGS_TAB_ID);
    if (tabBtn) tabBtn.setAttribute("data-agy-tab-active", "false");
    const view = document.getElementById(ACCOUNTS_VIEW_ID);
    if (view) view.hidden = true;
    restoreHiddenSettingsContentPane("data-agy-hidden-by-accounts");
    clearSettingsViewHost();
  }

  const APPEARANCE_PANEL_ID = "agy-appearance-panel";
  const THEME_STORAGE_KEY = "agy.customTheme.v1";
  const THEME_STYLE_ID = "agy-theme-style";
  const LEGACY_THEME_STYLE_ID = "agy-custom-theme-style";
  let bgSearchQuery = "";
  let bgExpanded = false;
  let themeFilter = "all"; // "all" | "light" | "dark"
  let lastClickedSettingsTab = "";

  const AGY_THEME_PRESETS = [
    { name: "abstract", label: "Abstract", background: "#08080a", accent: "#f4f5f6", fg: "#f4f5f6", light: false },
    { name: "default", label: "Default", background: "#141418", accent: "#f4f5f6", fg: "#f3f3f7", light: false, native: true },
    { name: "pink", label: "Hot Pink", background: "#d9468f", accent: "#ff2e93", ribbon: "#ffffff", fg: "#ffffff", light: false },
    { name: "dark", label: "Dark", background: "#000000", accent: "#ffffff", fg: "#f2f2f2", light: false },
    { name: "light", label: "Light", background: "#f5f5f4", accent: "#111111", fg: "#111111", light: true },
    { name: "blue", label: "Blue", background: "#070b16", accent: "#5b8cff", fg: "#f2f2f2", light: false },
    { name: "amoled-blue", label: "AMOLED Blue", background: "#000000", accent: "#3b82f6", fg: "#f2f2f2", light: false },
    { name: "slate", label: "Slate", background: "#0f172a", accent: "#94a3b8", fg: "#e2e8f0", light: false },
    { name: "midnight", label: "Midnight", background: "#0a0f1e", accent: "#c7d2fe", fg: "#e6e9f5", light: false },
    { name: "ocean", label: "Ocean", background: "#06141d", accent: "#4cc9f0", fg: "#e3f4fb", light: false },
    { name: "nord", label: "Nord", background: "#2e3440", accent: "#88c0d0", fg: "#eceff4", light: false },
    { name: "tokyo", label: "Tokyo Night", background: "#1a1b26", accent: "#7aa2f7", fg: "#c0caf5", light: false },
    { name: "onedark", label: "One Dark", background: "#282c34", accent: "#61afef", fg: "#abb2bf", light: false },
    { name: "palenight", label: "Palenight", background: "#292d3e", accent: "#c792ea", fg: "#a6accd", light: false },
    { name: "dracula", label: "Dracula", background: "#282a36", accent: "#bd93f9", fg: "#f8f8f2", light: false },
    { name: "mocha", label: "Mocha", background: "#1e1e2e", accent: "#cba6f7", fg: "#cdd6f4", light: false },
    { name: "kanagawa", label: "Kanagawa", background: "#1f1f28", accent: "#957fb8", fg: "#dcd7ba", light: false },
    { name: "everforest", label: "Everforest", background: "#2d353b", accent: "#a7c080", fg: "#d3c6aa", light: false },
    { name: "gruvbox", label: "Gruvbox", background: "#282828", accent: "#fabd2f", fg: "#ebdbb2", light: false },
    { name: "ayu", label: "Ayu Mirage", background: "#1f2430", accent: "#ffcc66", fg: "#cccac2", light: false },
    { name: "rosepine", label: "Rose Pine", background: "#191724", accent: "#ebbcba", fg: "#e0def4", light: false },
    { name: "solarized", label: "Solarized", background: "#002b36", accent: "#2aa198", fg: "#93a1a1", light: false },
    { name: "monokai", label: "Monokai", background: "#272822", accent: "#a6e22e", fg: "#f8f8f2", light: false },
    { name: "forest", label: "Forest", background: "#0b1410", accent: "#7bd389", fg: "#e3efe6", light: false },
    { name: "terminal", label: "Terminal", background: "#000000", accent: "#33ff33", fg: "#c8ffc8", light: false },
    { name: "ember", label: "Ember", background: "#120c0a", accent: "#ff7a45", fg: "#f3ece8", light: false },
    { name: "crimson", label: "Crimson", background: "#120508", accent: "#e63946", fg: "#f7e8ea", light: false },
    { name: "cyberpunk", label: "Cyberpunk", background: "#0b0b14", accent: "#ff2a6d", fg: "#e8e8ff", light: false },
    { name: "synthwave", label: "Synthwave", background: "#241b3a", accent: "#ff7edb", fg: "#f4ecff", light: false },
    { name: "coffee", label: "Coffee", background: "#1b1512", accent: "#d4a373", fg: "#f1e9e2", light: false },
    { name: "sepia", label: "Sepia", background: "#f3ead8", accent: "#8a5a2b", fg: "#2b2118", light: true },
    { name: "lavender", label: "Lavender", background: "#f3f0fa", accent: "#6b4fbb", fg: "#221a33", light: true },
    { name: "mint", label: "Mint", background: "#eef7f2", accent: "#1f8a5b", fg: "#10261b", light: true },
    { name: "peach", label: "Peach", background: "#fff4ec", accent: "#d9532b", fg: "#33201a", light: true },
    { name: "nordlight", label: "Nord Light", background: "#eceff4", accent: "#5e81ac", fg: "#2e3440", light: true },
    { name: "christmas", label: "Christmas", background: "#0c1f17", accent: "#e23a3a", fg: "#fbf3e4", light: false },
    { name: "custom", label: "Custom", background: "#0b0b10", accent: "#f4f5f6", fg: "#f2f2f2", light: false },
  ];

  function getThemePresetsApi() {
    const api = window.__agyThemePresets;
    return api && typeof api === "object" ? api : null;
  }

  function getThemePresetsList() {
    const api = getThemePresetsApi();
    if (api) {
      if (Array.isArray(api.THEME_PRESETS) && api.THEME_PRESETS.length) return api.THEME_PRESETS;
      if (Array.isArray(api.PRESETS) && api.PRESETS.length) return api.PRESETS;
    }
    return AGY_THEME_PRESETS;
  }

  function canonicalizeThemeName(name) {
    const key = String(name || "default").trim().toLowerCase();
    const api = getThemePresetsApi();
    if (api && api.PRESET_ALIASES && api.PRESET_ALIASES[key]) {
      return api.PRESET_ALIASES[key];
    }
    return key;
  }

  function resolveThemePresetTokens(presetOrName, customOpts) {
    const api = getThemePresetsApi();
    if (api && typeof api.resolveThemeTokens === "function") {
      return api.resolveThemeTokens(presetOrName, customOpts);
    }
    const list = getThemePresetsList();
    const preset =
      presetOrName && typeof presetOrName === "object"
        ? presetOrName
        : list.find((t) => t.name === canonicalizeThemeName(presetOrName)) || list[0];
    const opts = customOpts && typeof customOpts === "object" ? customOpts : {};
    const isCustom = preset.name === "custom";
    const bgOverride = opts.bgOverride && /^#[0-9a-f]{6}$/i.test(opts.bgOverride) ? opts.bgOverride.toLowerCase() : "";
    const accentOverride =
      opts.accentOverride && /^#[0-9a-f]{6}$/i.test(opts.accentOverride) ? opts.accentOverride.toLowerCase() : "";
    const ribbonOverride =
      opts.ribbonOverride && /^#[0-9a-f]{6}$/i.test(opts.ribbonOverride) ? opts.ribbonOverride.toLowerCase() : "";
    const bg = bgOverride || (isCustom ? opts.customBg || preset.bg || preset.background : preset.bg || preset.background);
    const accent = accentOverride || (isCustom ? opts.customAccent || preset.accent : preset.accent);
    const ribbon = ribbonOverride || accent;
    const light = isCustom || Boolean(bgOverride) ? isLightHex(bg) : Boolean(preset.light);
    const fg = isCustom || Boolean(bgOverride) ? (light ? "#111111" : "#f2f2f2") : preset.fg || (light ? "#111111" : "#f2f2f2");
    return Object.assign({}, preset, {
      bg,
      background: bg,
      accent,
      ribbon,
      light,
      fg,
      fgMuted: preset.fgMuted || (light ? "#555555" : "#a0a0b0"),
      sidebar: preset.sidebar || bg,
      sidebarActive: preset.sidebarActive || accent,
      newChatBg: preset.newChatBg || accent,
      newChatBorder: preset.newChatBorder || accent,
      composerBg: preset.composerBg || bg,
      composerBorder: preset.composerBorder || (light ? "#d4d4d8" : "#30303d"),
      sshPillBg: preset.sshPillBg || bg,
      sshPillBorder: preset.sshPillBorder || accent,
      card: preset.card || bg,
      border: preset.border || (light ? "#d4d4d8" : "#30303d"),
    });
  }

  function isLightHex(hex) {
    const api = getThemePresetsApi();
    if (api && typeof api.isLightHex === "function") {
      return api.isLightHex(hex);
    }
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return false;
    const v = parseInt(m[1], 16);
    const r = ((v >> 16) & 255) / 255;
    const g = ((v >> 8) & 255) / 255;
    const b = (v & 255) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
  }

  function loadCustomTheme() {
    try {
      const raw = window.localStorage?.getItem(THEME_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const canonical = canonicalizeThemeName(parsed.name);
          const list = getThemePresetsList();
          if (list.some((t) => t.name === canonical) || AGY_THEME_PRESETS.some((t) => t.name === parsed.name)) {
            const name = list.some((t) => t.name === canonical) ? canonical : parsed.name;
            return {
              name,
              customBg: /^#[0-9a-f]{6}$/i.test(parsed.customBg || "") ? parsed.customBg.toLowerCase() : "#0b0b10",
              customAccent: /^#[0-9a-f]{6}$/i.test(parsed.customAccent || "") ? parsed.customAccent.toLowerCase() : "#f4f5f6",
              accentOverride: /^#[0-9a-f]{6}$/i.test(parsed.accentOverride || "") ? parsed.accentOverride.toLowerCase() : "",
              bgOverride: /^#[0-9a-f]{6}$/i.test(parsed.bgOverride || "") ? parsed.bgOverride.toLowerCase() : "",
              ribbonOverride: /^#[0-9a-f]{6}$/i.test(parsed.ribbonOverride || "") ? parsed.ribbonOverride.toLowerCase() : "",
            };
          }
        }
      }
    } catch {}
    return {
      name: "pink",
      customBg: "#d9468f",
      customAccent: "#ff2e93",
      accentOverride: "",
      bgOverride: "",
      ribbonOverride: "",
    };
  }

  function syncNativeThemeModeButton(light) {
    try {
      const targetWord = light ? "light" : "dark";
      const dialogs = document.querySelectorAll("[role='dialog']");
      for (const dlg of dialogs) {
        for (const btn of dlg.querySelectorAll("button, [role='radio'], [role='tab']")) {
          if (!(btn instanceof HTMLElement)) continue;
          if (btn.closest(`#${APPEARANCE_PANEL_ID}`)) continue;
          const txt = (btn.textContent || "").trim().toLowerCase();
          const aria = (btn.getAttribute("aria-label") || "").trim().toLowerCase();
          const isMatch =
            txt === targetWord ||
            txt === `${targetWord} mode` ||
            txt === `${targetWord} theme` ||
            aria === targetWord ||
            aria === `${targetWord} mode` ||
            aria === `${targetWord} theme`;
          if (!isMatch) continue;
          const alreadyActive =
            btn.getAttribute("aria-checked") === "true" ||
            btn.getAttribute("aria-pressed") === "true" ||
            btn.getAttribute("aria-selected") === "true" ||
            btn.getAttribute("data-state") === "checked" ||
            btn.getAttribute("data-state") === "active";
          if (!alreadyActive) {
            btn.click();
          }
          return;
        }
      }
    } catch {}
  }

  function syncBackgroundThemeColors(themeCfg, opts = {}) {
    const engine = window.__agyBackgrounds;
    if (!engine || typeof engine.setConfig !== "function") return;
    const cfg = themeCfg || loadCustomTheme();
    const tokens = resolveThemePresetTokens(cfg.name, {
      customBg: cfg.customBg,
      customAccent: cfg.customAccent,
      accentOverride: cfg.accentOverride || "",
      bgOverride: cfg.bgOverride || "",
      ribbonOverride: cfg.ribbonOverride || "",
    });
    const accent = cfg.accentOverride || (tokens.native ? "#f4f5f6" : tokens.accent || "#f4f5f6");
    const bgColor = cfg.bgOverride || (!tokens.native ? tokens.bg || tokens.background || "" : "");
    const ribbonColor = cfg.ribbonOverride || (!tokens.native && tokens.ribbon ? tokens.ribbon : "");
    engine.setConfig({ accent, bgColor, ribbonColor }, opts);
  }

  function applyCustomTheme(themeCfg, opts = {}) {
    const root = document.documentElement;
    const legacyEl = document.getElementById(LEGACY_THEME_STYLE_ID);
    if (legacyEl) legacyEl.remove();
    let styleEl = document.getElementById(THEME_STYLE_ID);
    if (!themeCfg || (themeCfg.name === "default" && !themeCfg.accentOverride && !themeCfg.bgOverride)) {
      root.classList.remove("agy-custom-theme-active", "agy-custom-theme-light", "agy-custom-theme-dark", "agy-theme-light");
      root.removeAttribute("data-agy-theme");
      if (root.dataset.agyOrigThemeClass !== undefined) {
        root.classList.toggle("dark", root.dataset.agyOrigThemeClass === "dark");
        root.classList.toggle("light", root.dataset.agyOrigThemeClass === "light");
        delete root.dataset.agyOrigThemeClass;
      }
      if (root.dataset.agyOrigDataTheme !== undefined) {
        if (root.dataset.agyOrigDataTheme) root.setAttribute("data-theme", root.dataset.agyOrigDataTheme);
        else root.removeAttribute("data-theme");
        delete root.dataset.agyOrigDataTheme;
      }
      if (styleEl) styleEl.remove();
      syncThemeClass();
      if (opts.syncBg !== false) syncBackgroundThemeColors(themeCfg, { persist: opts.persistBg !== false });
      return;
    }

    const api = getThemePresetsApi();
    const customOpts = {
      customBg: themeCfg.customBg,
      customAccent: themeCfg.customAccent,
      accentOverride: themeCfg.accentOverride || "",
      bgOverride: themeCfg.bgOverride || "",
      ribbonOverride: themeCfg.ribbonOverride || "",
    };
    const tokens = resolveThemePresetTokens(themeCfg.name, customOpts);
    const bg = tokens.bg || tokens.background || "#0b0b10";
    const accent = tokens.accent || "#9333ea";
    const light = Boolean(tokens.light);
    const fg = tokens.fg || (light ? "#111111" : "#f2f2f2");
    const accentFg = tokens.accentFg || (isLightHex(accent) ? "#111111" : "#ffffff");

    if (root.dataset.agyOrigThemeClass === undefined) {
      root.dataset.agyOrigThemeClass = root.classList.contains("dark")
        ? "dark"
        : root.classList.contains("light")
          ? "light"
          : "";
    }
    if (root.dataset.agyOrigDataTheme === undefined) {
      root.dataset.agyOrigDataTheme = root.getAttribute("data-theme") || "";
    }
    root.classList.add("agy-custom-theme-active");
    root.classList.toggle("agy-custom-theme-light", light);
    root.classList.toggle("agy-custom-theme-dark", !light);
    root.classList.toggle("agy-theme-light", light);
    root.classList.toggle("agy-theme-dark", !light);
    root.classList.remove(light ? "dark" : "light");
    root.classList.add(light ? "light" : "dark");
    root.setAttribute("data-theme", light ? "light" : "dark");
    root.setAttribute("data-agy-theme", tokens.name || themeCfg.name);

    if (opts.syncNative !== false) {
      syncNativeThemeModeButton(light);
    }

    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = THEME_STYLE_ID;
      document.head.appendChild(styleEl);
    }

    const bgActiveOverrideCss = `
html.agy-custom-theme-active.agy-bg-active,
html.agy-custom-theme-active.agy-bg-active body,
html.agy-custom-theme-active.agy-bg-active [data-theme] {
  --body-background: transparent !important;
  --background: transparent !important;
  --color-background: transparent !important;
  --shell: transparent !important;
  --shell-canvas: transparent !important;
  --bg-primary: transparent !important;
}
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass body,
html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [data-theme] {
  --sidebar: color-mix(in srgb, var(--agy-theme-sidebar, ${bg}) 60%, transparent) !important;
  --color-sidebar: color-mix(in srgb, var(--agy-theme-sidebar, ${bg}) 60%, transparent) !important;
  --sidebar-secondary: color-mix(in srgb, var(--agy-theme-sidebar-active, ${bg}) 64%, transparent) !important;
  --color-sidebar-secondary: color-mix(in srgb, var(--agy-theme-sidebar-active, ${bg}) 64%, transparent) !important;
  --card: color-mix(in srgb, var(--agy-theme-card, ${bg}) 68%, transparent) !important;
  --color-card: color-mix(in srgb, var(--agy-theme-card, ${bg}) 68%, transparent) !important;
  --secondary: color-mix(in srgb, var(--agy-theme-secondary, ${bg}) 66%, transparent) !important;
  --color-secondary: color-mix(in srgb, var(--agy-theme-secondary, ${bg}) 66%, transparent) !important;
}
`;

    if (api && typeof api.buildThemeCss === "function") {
      styleEl.textContent = api.buildThemeCss(tokens, customOpts) + bgActiveOverrideCss;
      tagThemeSurfaces(true);
      if (opts.syncBg !== false) syncBackgroundThemeColors(themeCfg, { persist: opts.persistBg !== false });
      return;
    }

    styleEl.textContent = `
:root, html.agy-custom-theme-active {
  --agy-theme-bg: ${bg};
  --agy-theme-accent: ${accent};
  --agy-theme-fg: ${fg};
  --agy-theme-surface: color-mix(in srgb, ${bg} 92%, ${fg});
  --agy-theme-raised: color-mix(in srgb, ${bg} 86%, ${fg});
  --agy-theme-border: color-mix(in srgb, ${fg} 15%, transparent);
  --agy-m3-accent: ${accent} !important;
  --agy-m3-accent-fg: ${accentFg} !important;
  --agy-m3-text: ${fg} !important;
  --agy-m3-text-muted: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --agy-m3-surface: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --agy-m3-surface-subtle: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --agy-m3-input-bg: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --agy-m3-border: color-mix(in srgb, ${fg} 16%, transparent) !important;
  --body-background: ${bg} !important;
  --shell: ${bg} !important;
  --shell-canvas: ${bg} !important;
  --background: ${bg} !important;
  --color-background: ${bg} !important;
  --foreground: ${fg} !important;
  --color-foreground: ${fg} !important;
  --bg-primary: ${bg} !important;
  --bg-secondary: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --bg-tertiary: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --bg-hover: color-mix(in srgb, ${fg} 8%, ${bg}) !important;
  --bg-input: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --text-primary: ${fg} !important;
  --text-secondary: color-mix(in srgb, ${fg} 78%, ${bg}) !important;
  --text-muted: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --primary: ${accent} !important;
  --color-primary: ${accent} !important;
  --primary-foreground: ${accentFg} !important;
  --color-primary-foreground: ${accentFg} !important;
  --cta: ${accent} !important;
  --cta-foreground: ${accentFg} !important;
  --accent-hover: color-mix(in srgb, ${accent} 26%, ${bg}) !important;
  --card: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --color-card: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --card-border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --color-card-border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --card-foreground: ${fg} !important;
  --popover: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --popover-foreground: ${fg} !important;
  --secondary: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --color-secondary: color-mix(in srgb, ${bg} 88%, ${fg}) !important;
  --secondary-foreground: ${fg} !important;
  --color-secondary-foreground: ${fg} !important;
  --muted: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --color-muted: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --muted-foreground: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --color-muted-foreground: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --accent: color-mix(in srgb, ${accent} 18%, ${bg}) !important;
  --accent-foreground: ${fg} !important;
  --border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --color-border: color-mix(in srgb, ${fg} 15%, transparent) !important;
  --input: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --ring: ${accent} !important;
  --sidebar: color-mix(in srgb, ${bg} 96%, ${fg}) !important;
  --color-sidebar: color-mix(in srgb, ${bg} 96%, ${fg}) !important;
  --sidebar-secondary: color-mix(in srgb, ${bg} 92%, ${fg}) !important;
  --color-sidebar-secondary: color-mix(in srgb, ${bg} 92%, ${fg}) !important;
  --sidebar-muted: color-mix(in srgb, ${fg} 55%, ${bg}) !important;
  --color-sidebar-muted: color-mix(in srgb, ${fg} 55%, ${bg}) !important;
  --sidebar-foreground: ${fg} !important;
  --sidebar-border: color-mix(in srgb, ${fg} 14%, transparent) !important;
  --vscode-editor-background: ${bg} !important;
  --vscode-sideBar-background: color-mix(in srgb, ${bg} 96%, ${fg}) !important;
  --vscode-panel-background: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --vscode-titleBar-activeBackground: ${bg} !important;
  --vscode-menu-background: color-mix(in srgb, ${bg} 94%, ${fg}) !important;
  --vscode-input-background: color-mix(in srgb, ${bg} 90%, ${fg}) !important;
  --vscode-foreground: ${fg} !important;
  --vscode-descriptionForeground: color-mix(in srgb, ${fg} 60%, ${bg}) !important;
  --vscode-focusBorder: ${accent} !important;
  color-scheme: ${light ? "light" : "dark"};
}
html.agy-custom-theme-active:not(.agy-bg-active) body,
html.agy-custom-theme-active:not(.agy-bg-active) #root {
  background-color: ${bg};
  color: ${fg};
}
html.agy-custom-theme-active.agy-bg-active body,
html.agy-custom-theme-active.agy-bg-active #root {
  background-color: transparent !important;
  color: ${fg};
}
html.agy-custom-theme-active #agy-appearance-panel input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-settings-accounts-view input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]),
html.agy-custom-theme-active #agy-add-account-modal input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]) {
  background-color: var(--agy-m3-surface-subtle) !important;
  color: var(--agy-m3-text) !important;
  border-color: var(--agy-m3-border) !important;
}
html.agy-custom-theme-active .agy-btn-primary {
  background-color: ${accent} !important;
  color: ${accentFg} !important;
}
` + bgActiveOverrideCss;
  }

  let lastTagScanAt = 0;
  let lastSshButtonScanAt = 0;

  function tagThemeSurfaces(force = false) {
    const now = Date.now();
    if (!force && now - lastTagScanAt < 1500) return;
    lastTagScanAt = now;
    try {
      // Tag key Antigravity surfaces once so themePresets.js rules style them consistently
      // even when native elements omit aria-label or data-testid attributes.
      const hasNewChat = Boolean(document.querySelector("[data-agy-role='new-chat']"));
      const hasSshPill = Boolean(document.querySelector("[data-agy-role='ssh-pill']"));
      const needSshFallbackScan = !hasSshPill && now - lastSshButtonScanAt >= 10_000;
      if (force || !hasNewChat || needSshFallbackScan) {
        lastSshButtonScanAt = now;
        const buttons = document.querySelectorAll("button:not([data-agy-role]), [role='button']:not([data-agy-role])");
        for (const el of buttons) {
          if (!(el instanceof HTMLElement)) continue;
          const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!txt || txt.length > 42) continue;
          const isNewChat = /^\+?\s*new conversation$/i.test(txt);
          const isSsh = !isNewChat && /^ssh:\s*\S+/i.test(txt);
          if (!isNewChat && !isSsh) continue;
          if (el.closest(`#${APPEARANCE_PANEL_ID}, #${ACCOUNTS_VIEW_ID}, #${MENU_ID}, #${SIDEBAR_PROFILE_BAR_ID}`)) continue;
          el.dataset.agyRole = isNewChat ? "new-chat" : "ssh-pill";
        }
      }

      // Batch getBoundingClientRect reads before DOM attribute writes to avoid layout thrashing.
      const composers = document.querySelectorAll(
        "textarea:not([data-agy-composer-checked='1']), [contenteditable='true']:not([data-agy-composer-checked='1'])"
      );
      const pendingBoxes = [];
      for (const input of composers) {
        if (!(input instanceof HTMLElement)) continue;
        if (input.closest("[role='dialog'], #agy-appearance-panel, #agy-settings-accounts-view, #agy-add-account-modal")) {
          input.dataset.agyComposerChecked = "1";
          continue;
        }
        const box =
          input.closest(".surface-composer-card") ||
          input.closest("[data-testid*='composer' i], form") ||
          input.parentElement?.parentElement;
        if (box instanceof HTMLElement && !box.dataset.agyRole) {
          pendingBoxes.push({ input, box });
        } else {
          input.dataset.agyComposerChecked = "1";
        }
      }
      if (pendingBoxes.length > 0) {
        const measured = pendingBoxes.map(({ input, box }) => ({
          input,
          box,
          rect: box.getBoundingClientRect(),
        }));
        for (const { input, box, rect } of measured) {
          if (rect.width >= 200 && rect.height >= 36 && rect.height <= 360) {
            box.dataset.agyRole = "composer";
            input.dataset.agyComposerChecked = "1";
          }
        }
      }

      // Tag composer submit/send buttons so bright themes never leave them harsh black.
      const composerCards = document.querySelectorAll(".surface-composer-card, [data-agy-role='composer']");
      for (const card of composerCards) {
        let taggedSubmit = Boolean(card.querySelector("[data-agy-role='composer-submit']"));
        const btns = Array.from(card.querySelectorAll("button:not([data-agy-role='composer-submit'])"));
        for (const btn of btns) {
          if (!(btn instanceof HTMLElement)) continue;
          const type = (btn.getAttribute("type") || "").toLowerCase();
          const testId = (btn.getAttribute("data-testid") || "").toLowerCase();
          const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").toLowerCase();
          const txt = (btn.textContent || "").trim().toLowerCase();
          if (
            type === "submit" ||
            testId === "send-button" ||
            btn.classList.contains("agy-send-button") ||
            /\bsend\b|\bsubmit\b/.test(aria) ||
            txt === "send"
          ) {
            btn.dataset.agyRole = "composer-submit";
            taggedSubmit = true;
          }
        }
        if (!taggedSubmit && btns.length > 0) {
          const fallbackCandidates = [];
          for (let i = btns.length - 1; i >= 0; i--) {
            const btn = btns[i];
            if (!(btn instanceof HTMLElement)) continue;
            if (!force && btn.dataset?.agySubmitChecked === "1") continue;
            const txt = (btn.textContent || "").trim();
            if (txt.length > 0) {
              btn.dataset.agySubmitChecked = "1";
              continue;
            }
            const testId = (btn.getAttribute("data-testid") || "").toLowerCase();
            if (
              testId.includes("voice") ||
              testId.includes("cancel") ||
              btn.closest("[data-testid='voice-live-pill']")
            ) {
              btn.dataset.agySubmitChecked = "1";
              continue;
            }
            const aria = (btn.getAttribute("aria-label") || btn.getAttribute("title") || "").toLowerCase();
            if (/\bclose\b|\bremove\b|\bdelete\b|\bcancel\b|\bmic\b|\bvoice\b|\battach\b|\brecord\b/.test(aria)) {
              btn.dataset.agySubmitChecked = "1";
              continue;
            }
            fallbackCandidates.push(btn);
          }
          if (fallbackCandidates.length > 0) {
            const measuredBtns = fallbackCandidates.map((btn) => {
              const rect = btn.getBoundingClientRect();
              const cs = getComputedStyle(btn);
              return { btn, rect, br: parseFloat(cs.borderTopLeftRadius) || 0 };
            });
            for (const { btn, rect, br } of measuredBtns) {
              const isCircular =
                rect.width >= 24 &&
                rect.width <= 48 &&
                Math.abs(rect.width - rect.height) <= 6 &&
                (br >= 12 || /\brounded-full\b/.test(btn.className || ""));
              if (isCircular) {
                btn.dataset.agyRole = "composer-submit";
                break;
              }
              if (rect.width > 0 || rect.height > 0) {
                btn.dataset.agySubmitChecked = "1";
              }
            }
          }
        }
      }

      // Tag Settings search wrapper so CSS applies a single clean border and centered icon,
      // and wire the sidebar search input into the Mods pane filter when Mods is active.
      for (const staleCard of document.querySelectorAll('.agy-card[data-agy-role="settings-search"]')) {
        staleCard.removeAttribute("data-agy-role");
      }
      const searchInputs = document.querySelectorAll(
        "input[data-settings-search='true'], input[data-testid='settings-search-input'], [role='dialog'] input[placeholder*='Search' i], [role='dialog'] input[type='search']"
      );
      for (const inp of searchInputs) {
        if (
          !(inp instanceof HTMLElement) ||
          inp.closest(
            `#${APPEARANCE_PANEL_ID}, #${MODS_VIEW_ID}, #${MODELS_PERSONA_PANEL_ID}, #${ACCOUNTS_VIEW_ID}, #${MM_VIEW_ID}, .agy-card, [data-agy-opencode-free-card="1"], [data-agy-sysprompt-card="1"]`
          )
        ) {
          continue;
        }
        const wrap = inp.parentElement;
        if (wrap instanceof HTMLElement && !wrap.dataset.agyRole && !wrap.classList?.contains("agy-card")) {
          wrap.dataset.agyRole = "settings-search";
        }
        if (inp.dataset && inp.dataset.agyModsSearchBound !== "1") {
          inp.dataset.agyModsSearchBound = "1";
          const syncSidebarModsSearch = () => {
            const nextQ = String(inp.value || "");
            if (modsTabActive) {
              applyModsSearchFilter(nextQ, { fromSidebar: true });
            } else {
              modsSearchQuery = nextQ;
              if (!nextQ) applyModsSearchFilter("", { fromSidebar: true });
            }
          };
          inp.addEventListener("input", syncSidebarModsSearch);
          inp.addEventListener("search", syncSidebarModsSearch);
          inp.addEventListener("keydown", (ev) => {
            if (ev.key === "Escape" && modsTabActive) {
              modsSearchQuery = "";
              applyModsSearchFilter("", { fromSidebar: true });
            }
          });
        }
      }
    } catch {}
  }

  let applyingLocalAppearance = false;
  let unsubLocalAppearance = null;

  function publishLocalAppearance(partial) {
    if (applyingLocalAppearance || !partial || typeof partial !== "object") return;
    const bridge = window.agyMultiMonitorBridge;
    if (bridge && typeof bridge.saveLocalAppearance === "function") {
      try {
        void Promise.resolve(bridge.saveLocalAppearance(partial)).catch(() => {});
      } catch {}
    }
  }

  function applyIncomingLocalAppearance(ap) {
    if (!ap || typeof ap !== "object" || applyingLocalAppearance) return;
    applyingLocalAppearance = true;
    try {
      if (ap.mods && typeof ap.mods === "object") {
        const cleanMods = sanitizeModsObject(ap.mods);
        localModsSnapshot = { ...cleanMods };
        writeModsCache(cleanMods);
        latestConfig =
          latestConfig && typeof latestConfig === "object"
            ? { ...latestConfig, mods: cleanMods }
            : { mods: cleanMods };
        try {
          window.localStorage?.setItem?.("agy.mods.v1", JSON.stringify(cleanMods));
        } catch {}
        syncModsRuntime();
        if (modsTabActive) renderModsViewContent();
      }
      if (ap.theme && typeof ap.theme === "object") {
        try {
          window.localStorage?.setItem(THEME_STORAGE_KEY, JSON.stringify(ap.theme));
        } catch {}
        applyCustomTheme(ap.theme, { syncNative: true, syncBg: false });
      }
      if (ap.background && typeof ap.background === "object") {
        try {
          window.localStorage?.setItem("agy.customBackground.v1", JSON.stringify(ap.background));
        } catch {}
        if (typeof window.__agyBackgrounds?.apply === "function") {
          window.__agyBackgrounds.apply(ap.background);
        } else {
          syncCustomThemeModState({ syncNative: false, persistBg: false });
        }
      }
    } finally {
      applyingLocalAppearance = false;
    }
  }

  function bindLocalAppearanceSync() {
    const bridge = window.agyMultiMonitorBridge;
    if (!bridge || typeof bridge.onLocalAppearanceChange !== "function") return;
    if (unsubLocalAppearance) {
      try { unsubLocalAppearance(); } catch {}
      unsubLocalAppearance = null;
    }
    unsubLocalAppearance = bridge.onLocalAppearanceChange(applyIncomingLocalAppearance);
    if (typeof bridge.getLocalAppearance === "function") {
      void Promise.resolve(bridge.getLocalAppearance())
        .then((ap) => {
          if (ap && typeof ap === "object" && (ap.theme || ap.background || ap.mods)) {
            applyIncomingLocalAppearance(ap);
          }
        })
        .catch(() => {});
    }
  }

  bindLocalAppearanceSync();
  window.addEventListener("agy-mm-bridge-ready", bindLocalAppearanceSync);

  function saveAndApplyCustomTheme(next) {
    try {
      window.localStorage?.setItem(THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    const isCustomSelection = Boolean(next && (next.name !== "default" || next.accentOverride || next.bgOverride));
    let payload = { theme: next };
    if (isCustomSelection && !isModEnabled("customTheme")) {
      const nextMods = { ...getModsState(), customTheme: true };
      latestConfig =
        latestConfig && typeof latestConfig === "object"
          ? { ...latestConfig, mods: nextMods, theme: next }
          : { mods: nextMods, theme: next };
      payload = { theme: next, mods: nextMods };
      if (modsTabActive) renderModsViewContent();
    }
    publishLocalAppearance(payload);
    if (typeof window.agyAccountBridge?.saveConfig === "function") {
      void Promise.resolve(window.agyAccountBridge.saveConfig(payload)).catch(() => {});
    }
    applyCustomTheme(next, { syncNative: true, syncBg: true });
  }

  syncCustomThemeModState({ syncNative: false, persistBg: false });
  applySnowEffectModState();

  function isAppearancePaneActive(info) {
    if (!info || !info.contentPane || accountsTabActive) return false;
    if (lastClickedSettingsTab === "appearance") return true;
    const appBtn = info.siblingBtns?.find((b) => getCleanNavButtonLabel(b) === "appearance");
    if (appBtn) {
      if (
        appBtn.getAttribute("aria-selected") === "true" ||
        appBtn.getAttribute("data-state") === "active" ||
        appBtn.getAttribute("aria-current") === "page" ||
        appBtn.getAttribute("data-active") === "true"
      ) {
        return true;
      }
      const cls = String(appBtn.className || "").toLowerCase();
      if (cls.includes("active") || cls.includes("selected")) return true;
      const bg = getComputedStyle(appBtn).backgroundColor;
      if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
        return true;
      }
    }
    // Antigravity renders settings headings in divs/spans as well as h1-h3.
    const nodes = info.contentPane.querySelectorAll("h1, h2, h3, [role='heading'], div, span, label");
    let checked = 0;
    for (const el of nodes) {
      if (++checked > 120) break;
      if (el.closest(`#${APPEARANCE_PANEL_ID}`)) continue;
      if (el.childElementCount > 0) continue;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (
        txt === "appearance" ||
        txt === "theme" ||
        txt === "theme mode" ||
        txt === "dark theme" ||
        txt === "light theme" ||
        txt === "color theme" ||
        txt === "custom theme"
      ) {
        return true;
      }
    }
    return false;
  }

  const BG_PREVIEW_STYLES = {
    none: "linear-gradient(135deg, rgba(128,128,140,0.14) 0%, rgba(128,128,140,0.05) 100%)",
    "custom-wallpaper":
      "radial-gradient(circle at 75% 28%, rgba(251,191,36,0.75), transparent 42%), linear-gradient(160deg, #1e1b4b 0%, #7c3aed 48%, #f472b6 100%)",
    "acid-squares":
      "repeating-conic-gradient(from 0deg, rgba(163,230,53,0.45) 0% 25%, rgba(6,182,212,0.28) 0% 50%) 0 0 / 12px 12px, radial-gradient(circle at 30% 35%, #84cc16, #052e16 80%)",
    "aero-shards":
      "linear-gradient(125deg, #0c192c 0%, #0284c7 35%, rgba(224,242,254,0.85) 50%, #0369a1 64%, #082f49 100%)",
    antigravity:
      "radial-gradient(circle at 50% 50%, transparent 22%, rgba(168,85,247,0.85) 34%, rgba(56,189,248,0.55) 44%, transparent 56%), radial-gradient(circle at 20% 25%, #fff 1px, transparent 2px), #09071a",
    aurora:
      "radial-gradient(ellipse at 25% 25%, rgba(52,211,153,0.82), transparent 60%), radial-gradient(ellipse at 75% 30%, rgba(139,92,246,0.78), transparent 58%), linear-gradient(180deg, #07131f 0%, #0b1026 100%)",
    balatro:
      "conic-gradient(from 40deg at 50% 50%, #dc2626, #2563eb, #f59e0b, #7c3aed, #dc2626)",
    ballpit:
      "radial-gradient(circle at 24% 40%, #fb7185 0%, #be123c 18%, transparent 22%), radial-gradient(circle at 56% 58%, #38bdf8 0%, #0284c7 18%, transparent 22%), radial-gradient(circle at 78% 34%, #fbbf24 0%, #d97706 16%, transparent 20%), #111322",
    beams:
      "repeating-linear-gradient(118deg, transparent 0 10px, rgba(192,132,252,0.5) 10px 13px, rgba(255,255,255,0.75) 13px 15px, transparent 15px 26px), linear-gradient(180deg, #090812, #1b1035)",
    "color-bends":
      "linear-gradient(115deg, #ec4899 0%, #8b5cf6 32%, #06b6d4 66%, #f59e0b 100%)",
    "crt-warp":
      "repeating-linear-gradient(0deg, rgba(0,0,0,0.35) 0 2px, transparent 2px 4px), radial-gradient(ellipse at 50% 50%, #22c55e 0%, #0f766e 48%, #042f2e 100%)",
    "dark-veil":
      "radial-gradient(ellipse at 65% 35%, rgba(139,92,246,0.58), transparent 62%), radial-gradient(ellipse at 30% 75%, rgba(59,130,246,0.38), transparent 58%), #07070c",
    dither:
      "radial-gradient(rgba(255,255,255,0.3) 1px, transparent 1px) 0 0 / 4px 4px, linear-gradient(135deg, #3b0764 0%, #a21caf 50%, #1d4ed8 100%)",
    "dot-field":
      "radial-gradient(rgba(196,181,253,0.72) 1.2px, transparent 1.5px) 0 0 / 7px 7px, radial-gradient(circle at 50% 50%, rgba(124,58,237,0.75), #090915 72%)",
    "dot-grid":
      "radial-gradient(rgba(56,189,248,0.75) 1.3px, transparent 1.6px) 0 0 / 8px 8px, linear-gradient(145deg, #0f172a, #1e1b4b)",
    "faulty-terminal":
      "repeating-linear-gradient(0deg, rgba(0,0,0,0.42) 0 2px, transparent 2px 4px), linear-gradient(90deg, #052e16 0%, #16a34a 22%, #052e16 40%, #22c55e 68%, #022c22 100%)",
    ferrofluid:
      "radial-gradient(circle at 35% 45%, #e2e8f0 0%, #475569 24%, #09090b 54%), radial-gradient(circle at 72% 60%, #94a3b8 0%, #18181b 38%, #030712 72%)",
    "floating-lines":
      "repeating-linear-gradient(164deg, transparent 0 5px, rgba(56,189,248,0.68) 5px 6.5px, transparent 6.5px 11px), linear-gradient(135deg, #061326, #1e1b4b)",
    "flux-lines":
      "repeating-radial-gradient(circle at 50% 50%, rgba(232,121,249,0.55) 0 1.5px, transparent 1.5px 6px), linear-gradient(135deg, #1e1b4b, #312e81)",
    galaxy:
      "radial-gradient(circle at 20% 30%, #fff 1px, transparent 2px), radial-gradient(circle at 74% 26%, #fde68a 1.2px, transparent 2.2px), radial-gradient(circle at 52% 68%, #7dd3fc 1px, transparent 2px), radial-gradient(ellipse at 55% 45%, rgba(124,58,237,0.62), #050510 74%)",
    "ghost-fibers":
      "repeating-linear-gradient(142deg, transparent 0 4px, rgba(165,243,252,0.42) 4px 5px, transparent 5px 10px), radial-gradient(ellipse at 40% 50%, #1e293b, #090b14)",
    "gradient-ascii":
      "repeating-linear-gradient(90deg, rgba(16,185,129,0.32) 0 4px, transparent 4px 7px), repeating-linear-gradient(0deg, rgba(6,182,212,0.28) 0 4px, transparent 4px 7px), linear-gradient(135deg, #042f2e, #0f172a)",
    "gradient-blinds":
      "repeating-linear-gradient(90deg, rgba(255,255,255,0.2) 0 6px, rgba(0,0,0,0.28) 6px 12px), radial-gradient(circle at 55% 40%, #f472b6, #312e81 75%)",
    "gradient-waves":
      "linear-gradient(170deg, #1e1b4b 0%, #9333ea 45%, #fb7185 78%, #fde68a 100%)",
    grainient:
      "radial-gradient(circle at 25% 30%, #fb923c, transparent 58%), radial-gradient(circle at 78% 70%, #6366f1, transparent 60%), linear-gradient(135deg, #3b0764, #1e1b4b)",
    "grid-distortion":
      "linear-gradient(rgba(168,85,247,0.42) 1px, transparent 1px) 0 0 / 11px 11px, linear-gradient(90deg, rgba(45,212,191,0.42) 1px, transparent 1px) 0 0 / 11px 11px, #0f1021",
    "grid-motion":
      "repeating-linear-gradient(135deg, rgba(99,102,241,0.32) 0 8px, rgba(15,23,42,0.85) 8px 16px), radial-gradient(circle at 60% 45%, #818cf8, #0f172a 65%)",
    "grid-scan":
      "linear-gradient(180deg, transparent 40%, rgba(34,211,238,0.85) 48%, transparent 56%), linear-gradient(rgba(34,211,238,0.35) 1px, transparent 1px) 0 0 / 10px 10px, linear-gradient(90deg, rgba(34,211,238,0.35) 1px, transparent 1px) 0 0 / 10px 10px, #06121e",
    hyperspeed:
      "conic-gradient(from 0deg at 50% 50%, #090616 0deg, #ec4899 18deg, #090616 36deg, #38bdf8 82deg, #090616 108deg, #f59e0b 195deg, #090616 225deg, #a855f7 305deg, #090616 360deg)",
    iridescence:
      "linear-gradient(125deg, #f9a8d4 0%, #c4b5fd 28%, #93c5fd 54%, #6ee7b7 78%, #fde68a 100%)",
    "letter-glitch":
      "repeating-linear-gradient(90deg, rgba(34,197,94,0.45) 0 3px, rgba(6,182,212,0.3) 3px 6px, rgba(236,72,153,0.28) 6px 9px, transparent 9px 14px), #0a0c10",
    lightfall:
      "repeating-linear-gradient(90deg, transparent 0 8px, rgba(147,197,253,0.65) 8px 10px, transparent 10px 18px), linear-gradient(180deg, #1e1b4b, #020617)",
    lightning:
      "linear-gradient(128deg, #090b1a 38%, #38bdf8 48%, #ffffff 50%, #818cf8 53%, #090b1a 64%)",
    "light-pillar":
      "linear-gradient(90deg, #090714 18%, rgba(168,85,247,0.75) 42%, #fef08a 50%, rgba(168,85,247,0.75) 58%, #090714 82%)",
    "light-rays":
      "conic-gradient(from 140deg at 50% -10%, transparent 0deg, rgba(253,224,71,0.62) 22deg, transparent 40deg, rgba(255,255,255,0.5) 62deg, transparent 84deg), #111827",
    "light-tunnel":
      "repeating-radial-gradient(circle at 50% 50%, #38bdf8 0 2px, #312e81 2px 6px, #090718 6px 10px)",
    "line-waves":
      "repeating-linear-gradient(172deg, transparent 0 3px, rgba(196,181,253,0.55) 3px 4px, transparent 4px 8px), radial-gradient(ellipse at 50% 50%, rgba(168,85,247,0.45), #0c0a1a 75%)",
    "liquid-chrome":
      "linear-gradient(135deg, #111827 0%, #e5e7eb 28%, #374151 50%, #f9fafb 72%, #0f172a 100%)",
    "liquid-ether":
      "radial-gradient(circle at 30% 40%, #2dd4bf, transparent 55%), radial-gradient(circle at 72% 60%, #8b5cf6, transparent 58%), #0a1026",
    "magic-rings":
      "repeating-radial-gradient(circle at 50% 50%, transparent 0 4px, rgba(192,132,252,0.78) 4px 5.5px, transparent 5.5px 10px), #0d071c",
    "magnet-lines":
      "repeating-linear-gradient(45deg, rgba(96,165,250,0.55) 0 2px, transparent 2px 9px), radial-gradient(circle at 68% 45%, rgba(168,85,247,0.5), #0f172a 70%)",
    "micro-slats":
      "repeating-linear-gradient(0deg, rgba(255,255,255,0.22) 0 1px, transparent 1px 3px), linear-gradient(135deg, #0f172a 0%, #6366f1 50%, #0f172a 100%)",
    "molten-metal":
      "radial-gradient(circle at 35% 50%, #fde047 0%, #f97316 32%, #991b1b 65%, #1c0a0a 100%)",
    orb:
      "radial-gradient(circle at 50% 50%, #090714 26%, #c084fc 38%, #f472b6 48%, #38bdf8 56%, #090714 70%)",
    particles:
      "radial-gradient(circle at 22% 35%, #fde68a 1.5px, transparent 2.5px), radial-gradient(circle at 48% 62%, #93c5fd 1.8px, transparent 3px), radial-gradient(circle at 76% 32%, #f9a8d4 1.6px, transparent 2.8px), radial-gradient(circle at 64% 72%, #fff 1.2px, transparent 2px), #0b1020",
    "pattern-waves":
      "radial-gradient(rgba(255,255,255,0.28) 1px, transparent 1px) 0 0 / 5px 5px, linear-gradient(145deg, #312e81 0%, #9333ea 55%, #1e293b 100%)",
    "pixel-blast":
      "repeating-conic-gradient(rgba(244,114,182,0.35) 0% 25%, rgba(56,189,248,0.28) 0% 50%) 0 0 / 8px 8px, radial-gradient(circle at 50% 50%, #f59e0b, #1e1b4b 78%)",
    "pixel-snow":
      "radial-gradient(#ffffff 1.2px, transparent 1.5px) 0 0 / 12px 12px, radial-gradient(#bfdbfe 1px, transparent 1.3px) 6px 6px / 12px 12px, linear-gradient(180deg, #0f172a, #1e3a5f)",
    plasma:
      "radial-gradient(ellipse at 30% 35%, #ec4899, transparent 55%), radial-gradient(ellipse at 70% 65%, #f59e0b, transparent 55%), #2e1065",
    "plasma-wave":
      "linear-gradient(135deg, #090718 0%, #06b6d4 35%, #ec4899 65%, #090718 100%)",
    prism:
      "linear-gradient(120deg, #090910 26%, #ef4444 40%, #eab308 48%, #22c55e 54%, #3b82f6 60%, #a855f7 68%, #090910 82%)",
    "prismatic-burst":
      "conic-gradient(from 20deg at 35% 50%, #f43f5e, #f59e0b, #10b981, #3b82f6, #8b5cf6, #f43f5e)",
    radar:
      "conic-gradient(from 220deg at 50% 50%, rgba(34,197,94,0.82) 0deg, transparent 70deg), repeating-radial-gradient(circle at 50% 50%, transparent 0 5px, rgba(34,197,94,0.4) 5px 6px, transparent 6px 11px), #041c0d",
    "ripple-grid":
      "radial-gradient(circle at 50% 50%, rgba(56,189,248,0.6) 0 18%, transparent 24%, rgba(129,140,248,0.45) 36%, transparent 48%), linear-gradient(rgba(148,163,184,0.22) 1px, transparent 1px) 0 0 / 9px 9px, linear-gradient(90deg, rgba(148,163,184,0.22) 1px, transparent 1px) 0 0 / 9px 9px, #0b1120",
    scanner:
      "linear-gradient(180deg, transparent 42%, rgba(244,63,94,0.88) 49%, rgba(56,189,248,0.85) 53%, transparent 60%), repeating-linear-gradient(0deg, rgba(255,255,255,0.08) 0 1px, transparent 1px 3px), #0a0a12",
    "shape-grid":
      "repeating-linear-gradient(90deg, rgba(129,140,248,0.26) 0 1px, transparent 1px 12px), repeating-linear-gradient(0deg, rgba(129,140,248,0.26) 0 1px, transparent 1px 12px), radial-gradient(circle at 55% 45%, rgba(232,121,249,0.55), #111322 65%)",
    "shape-waves":
      "linear-gradient(140deg, #1e1b4b 0%, #6366f1 38%, #2dd4bf 72%, #0f172a 100%)",
    "side-rays":
      "conic-gradient(from 55deg at 0% 50%, transparent 0deg, rgba(56,189,248,0.65) 18deg, transparent 36deg, rgba(167,139,250,0.55) 56deg, transparent 78deg), #0c1222",
    silk:
      "linear-gradient(130deg, #1f1028 0%, #7e22ce 34%, #f472b6 54%, #4c1d95 76%, #130b1c 100%)",
    "sliced-waves":
      "repeating-linear-gradient(90deg, transparent 0 4px, rgba(56,189,248,0.55) 4px 7px, rgba(168,85,247,0.45) 7px 10px, transparent 10px 14px), #090b1a",
    "soft-aurora":
      "radial-gradient(ellipse at 30% 35%, rgba(167,243,208,0.72), transparent 60%), radial-gradient(ellipse at 72% 60%, rgba(196,181,253,0.72), transparent 60%), #171a2b",
    threads:
      "radial-gradient(circle at 22% 28%, rgba(244,245,246,0.55) 0 1px, transparent 2px), radial-gradient(circle at 78% 72%, rgba(244,245,246,0.45) 0 1px, transparent 2px), repeating-linear-gradient(155deg, transparent 0 5px, rgba(244,245,246,0.52) 5px 6px, rgba(212,212,216,0.28) 6px 7.5px, transparent 7.5px 12px), #08080a",
    topography:
      "repeating-radial-gradient(ellipse at 45% 55%, transparent 0 4px, rgba(52,211,153,0.55) 4px 5px, transparent 5px 10px), #071714",
    waves:
      "repeating-linear-gradient(168deg, rgba(59,130,246,0.42) 0 4px, rgba(30,58,138,0.55) 4px 9px), linear-gradient(180deg, #0b1120, #1d4ed8)",
    "web-threads":
      "radial-gradient(circle at 30% 40%, rgba(255,255,255,0.78) 0 2px, transparent 10px), radial-gradient(circle at 72% 55%, rgba(192,132,252,0.85) 0 2px, transparent 12px), repeating-linear-gradient(32deg, transparent 0 7px, rgba(167,139,250,0.4) 7px 8px, transparent 8px 15px), #0c081c",
  };

  function getBgPreviewStyle(opt, cfg) {
    if (opt.id === "custom-wallpaper" && cfg?.customMediaUrl && cfg.customMediaType !== "video") {
      return `url("${cfg.customMediaUrl.replace(/"/g, '\\"')}") center / cover no-repeat`;
    }
    return (
      BG_PREVIEW_STYLES[opt.id] ||
      "linear-gradient(135deg, #1e1b4b 0%, #6d28d9 52%, #0ea5e9 100%)"
    );
  }

  function renderAppearancePanel(panel) {
    const engine = window.__agyBackgrounds;
    const cfg = engine ? engine.getConfig() : null;
    const themeCfg = loadCustomTheme();
    panel.innerHTML = "";

    // 0. Independent Browser Tabs (pinned only) & Sidebar controls
    const sidebarSection = document.createElement("div");
    sidebarSection.className = "agy-ap-sidebar-section";
    sidebarSection.setAttribute("data-agy-appearance-sidebar", "1");
    const sidebarTitle = document.createElement("div");
    sidebarTitle.className = "agy-bg-title";
    sidebarTitle.textContent = "Sidebar & Tab Bar";
    sidebarSection.appendChild(sidebarTitle);

    const getTs = () => window.__agyTabStrip?.getState?.() || {};

    const syncControls = () => {
      const s = getTs();
      const tbOn = s.tabBarEnabled !== false;
      const tbPos = s.tabBarPosition === "bottom" ? "bottom" : "top";
      const sbOn = s.sidebarVisible !== false;
      const sbPos = s.sidebarPosition === "right" ? "right" : "left";
      for (const el of sidebarSection.querySelectorAll("[data-tb-enabled]")) {
        el.classList.toggle("is-active", (el.dataset.tbEnabled === "1") === tbOn);
      }
      for (const el of sidebarSection.querySelectorAll("[data-tb-pos]")) {
        el.classList.toggle("is-active", tbOn && el.dataset.tbPos === tbPos);
      }
      for (const el of sidebarSection.querySelectorAll("[data-sb-visible]")) {
        el.classList.toggle("is-active", (el.dataset.sbVisible === "1") === sbOn);
      }
      for (const el of sidebarSection.querySelectorAll("[data-sb-pos]")) {
        el.classList.toggle("is-active", sbOn && el.dataset.sbPos === sbPos);
      }
      lastMenuRenderSig = "";
    };

    const tbRow = document.createElement("div");
    tbRow.className = "agy-ap-sidebar-row";
    const tbLabel = document.createElement("span");
    tbLabel.className = "agy-ap-sidebar-row-label";
    tbLabel.textContent = "Browser Tabs (Pinned)";
    const tbControls = document.createElement("div");
    tbControls.className = "agy-ap-sidebar-controls";
    const tbToggleSeg = document.createElement("div");
    tbToggleSeg.className = "agy-bg-seg";
    for (const [val, lbl] of [
      [true, "On"],
      [false, "Off"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "agy-bg-seg-btn";
      b.dataset.tbEnabled = val ? "1" : "0";
      b.textContent = lbl;
      b.addEventListener("click", () => {
        window.__agyTabStrip?.setTabBarEnabled?.(val);
        syncControls();
      });
      tbToggleSeg.appendChild(b);
    }
    const tbPosSeg = document.createElement("div");
    tbPosSeg.className = "agy-bg-seg";
    for (const [posId, posLabel] of [
      ["top", "Top"],
      ["bottom", "Bottom"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "agy-bg-seg-btn";
      b.dataset.tbPos = posId;
      b.textContent = posLabel;
      b.addEventListener("click", () => {
        window.__agyTabStrip?.setTabBarPosition?.(posId);
        syncControls();
      });
      tbPosSeg.appendChild(b);
    }
    tbControls.appendChild(tbToggleSeg);
    tbControls.appendChild(tbPosSeg);
    tbRow.appendChild(tbLabel);
    tbRow.appendChild(tbControls);
    sidebarSection.appendChild(tbRow);

    const sbRow = document.createElement("div");
    sbRow.className = "agy-ap-sidebar-row";
    const sbLabel = document.createElement("span");
    sbLabel.className = "agy-ap-sidebar-row-label";
    sbLabel.textContent = "Sidebar";
    const sbControls = document.createElement("div");
    sbControls.className = "agy-ap-sidebar-controls";
    const sbToggleSeg = document.createElement("div");
    sbToggleSeg.className = "agy-bg-seg";
    for (const [val, lbl] of [
      [true, "On"],
      [false, "Off"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "agy-bg-seg-btn";
      b.dataset.sbVisible = val ? "1" : "0";
      b.textContent = lbl;
      b.addEventListener("click", () => {
        window.__agyTabStrip?.setSidebarVisible?.(val);
        syncControls();
      });
      sbToggleSeg.appendChild(b);
    }
    const sbPosSeg = document.createElement("div");
    sbPosSeg.className = "agy-bg-seg";
    for (const [posId, posLabel] of [
      ["left", "Left"],
      ["right", "Right"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "agy-bg-seg-btn";
      b.dataset.sbPos = posId;
      b.textContent = posLabel;
      b.addEventListener("click", () => {
        window.__agyTabStrip?.setSidebarPosition?.(posId);
        syncControls();
      });
      sbPosSeg.appendChild(b);
    }
    sbControls.appendChild(sbToggleSeg);
    sbControls.appendChild(sbPosSeg);
    sbRow.appendChild(sbLabel);
    sbRow.appendChild(sbControls);
    sidebarSection.appendChild(sbRow);

    const sidebarHint = document.createElement("div");
    sidebarHint.className = "agy-ap-sidebar-hint";
    sidebarHint.textContent = "Browser tabs show your pinned conversations. Sidebar can be toggled and docked left or right independently.";
    sidebarSection.appendChild(sidebarHint);
    syncControls();
    panel.appendChild(sidebarSection);

    // 1. Compact Color Theme Strip (All / Light / Dark visual swatches)
    const themeHead = document.createElement("div");
    themeHead.className = "agy-ap-head";
    const themeTitle = document.createElement("div");
    themeTitle.className = "agy-bg-title";
    themeTitle.textContent = "Theme";
    const filterSeg = document.createElement("div");
    filterSeg.className = "agy-bg-seg";
    for (const [key, lbl] of [
      ["all", "All"],
      ["light", "Light"],
      ["dark", "Dark"],
    ]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `agy-bg-seg-btn${themeFilter === key ? " is-active" : ""}`;
      btn.textContent = lbl;
      btn.addEventListener("click", () => {
        themeFilter = key;
        renderAppearancePanel(panel);
      });
      filterSeg.appendChild(btn);
    }
    themeHead.appendChild(themeTitle);
    const themeHeaderRight = document.createElement("div");
    themeHeaderRight.style.display = "inline-flex";
    themeHeaderRight.style.alignItems = "center";
    themeHeaderRight.style.gap = "8px";
    const defaultThemeBtn = document.createElement("button");
    defaultThemeBtn.type = "button";
    defaultThemeBtn.className = "agy-bg-seg-btn";
    defaultThemeBtn.textContent = "Default";
    defaultThemeBtn.title = "Reset to default Hot Pink + Threads theme";
    defaultThemeBtn.addEventListener("click", () => {
      ensureCustomThemeModEnabled();
      saveAndApplyCustomTheme({
        name: "pink",
        customBg: "#d9468f",
        customAccent: "#ff2e93",
        accentOverride: "",
        bgOverride: "",
        ribbonOverride: "",
      });
      const engine = window.__agyBackgrounds;
      if (engine && typeof engine.setConfig === "function") {
        engine.setConfig({
          id: "threads",
          panelGlass: true,
          holidaySnow: true,
          accent: "#ff2e93",
          bgColor: "#d9468f",
          ribbonColor: "#ffffff",
        });
      }
      renderAppearancePanel(panel);
    });
    themeHeaderRight.appendChild(defaultThemeBtn);
    themeHeaderRight.appendChild(filterSeg);
    themeHead.appendChild(themeHeaderRight);
    panel.appendChild(themeHead);

    const themeGrid = document.createElement("div");
    themeGrid.className = "agy-theme-grid";
    const presetsList = getThemePresetsList();
    const customOpts = { customBg: themeCfg.customBg, customAccent: themeCfg.customAccent };
    for (const preset of presetsList) {
      if (themeFilter === "light" && !preset.light && preset.name !== "custom") continue;
      if (themeFilter === "dark" && preset.light) continue;
      const isSelected = canonicalizeThemeName(themeCfg.name) === preset.name;
      const t = resolveThemePresetTokens(preset, customOpts);
      const swatchBg = t.bg || t.background || "#141418";
      const swatchSidebar = t.sidebar || swatchBg;
      const swatchSidebarActive = t.sidebarActive || t.secondary || swatchBg;
      const swatchNewChatBg = t.newChatBg || t.accent || "#9333ea";
      const swatchNewChatBorder = t.newChatBorder || t.border || swatchNewChatBg;
      const swatchComposerBg = t.composerBg || t.card || swatchBg;
      const swatchComposerBorder = t.composerBorder || t.border || "rgba(128,128,140,0.35)";
      const swatchSshBg = t.sshPillBg || swatchSidebarActive;
      const swatchSshBorder = t.sshPillBorder || t.border || swatchSshBg;
      const swatchCard = t.card || swatchComposerBg;
      const swatchBorder = t.border || "rgba(128,128,140,0.28)";
      const swatchFg = t.fg || (t.light ? "#141414" : "#f3f3f7");
      const swatchFgMuted = t.fgMuted || swatchFg;
      const swatchAccent = t.accent || "#9333ea";

      const card = document.createElement("button");
      card.type = "button";
      card.className = `agy-theme-card${isSelected ? " is-selected" : ""}`;
      card.title = preset.label;
      card.style.setProperty("--swatch-bg", swatchBg);
      card.style.setProperty("--swatch-sidebar", swatchSidebar);
      card.style.setProperty("--swatch-sidebar-active", swatchSidebarActive);
      card.style.setProperty("--swatch-new-chat-bg", swatchNewChatBg);
      card.style.setProperty("--swatch-new-chat-border", swatchNewChatBorder);
      card.style.setProperty("--swatch-composer-bg", swatchComposerBg);
      card.style.setProperty("--swatch-composer-border", swatchComposerBorder);
      card.style.setProperty("--swatch-ssh-pill-bg", swatchSshBg);
      card.style.setProperty("--swatch-ssh-pill-border", swatchSshBorder);
      card.style.setProperty("--swatch-card", swatchCard);
      card.style.setProperty("--swatch-border", swatchBorder);
      card.style.setProperty("--swatch-fg", swatchFg);
      card.style.setProperty("--swatch-fg-muted", swatchFgMuted);
      card.style.setProperty("--swatch-accent", swatchAccent);

      const preview = document.createElement("div");
      preview.className = "agy-theme-preview";
      preview.innerHTML =
        '<div class="agy-theme-preview-rail">' +
          '<div class="agy-theme-preview-newchat"><span></span></div>' +
          '<div class="agy-theme-preview-row-active"></div>' +
          '<div class="agy-theme-preview-row-muted"></div>' +
          '<div class="agy-theme-preview-row-muted is-short"></div>' +
          '<div class="agy-theme-preview-ssh"></div>' +
        "</div>" +
        '<div class="agy-theme-preview-main">' +
          '<div class="agy-theme-preview-bubble">' +
            '<div class="agy-theme-preview-bar"></div>' +
            '<div class="agy-theme-preview-line"></div>' +
          "</div>" +
          '<div class="agy-theme-preview-composer">' +
            '<span class="agy-theme-preview-composer-line"></span>' +
            '<span class="agy-theme-preview-send"></span>' +
          "</div>" +
        "</div>";

      const metaTop = document.createElement("div");
      metaTop.className = "agy-theme-meta-top";
      const nameEl = document.createElement("span");
      nameEl.className = "agy-theme-name";
      nameEl.textContent = preset.label;
      const radio = document.createElement("span");
      radio.className = "agy-theme-radio";
      metaTop.appendChild(nameEl);
      metaTop.appendChild(radio);

      card.appendChild(preview);
      card.appendChild(metaTop);
      card.addEventListener("click", () => {
        saveAndApplyCustomTheme({
          ...themeCfg,
          name: preset.name,
          accentOverride: "",
          bgOverride: "",
          ribbonOverride: "",
        });
        renderAppearancePanel(panel);
      });
      themeGrid.appendChild(card);
    }
    panel.appendChild(themeGrid);

    // Fine-tuneable Colors section: Accent + Background + Ribbon / Shader
    const activeTokens = resolveThemePresetTokens(themeCfg.name, {
      customBg: themeCfg.customBg,
      customAccent: themeCfg.customAccent,
      accentOverride: themeCfg.accentOverride || "",
      bgOverride: themeCfg.bgOverride || "",
      ribbonOverride: themeCfg.ribbonOverride || "",
    });
    const presetsApi = getThemePresetsApi();
    const accentSwatches = presetsApi?.ACCENT_SWATCHES || [
      { name: "Abstract White", hex: "#f4f5f6" },
      { name: "Blue", hex: "#5b8cff" },
      { name: "Cyan", hex: "#4cc9f0" },
      { name: "Violet", hex: "#a855f7" },
      { name: "Pink", hex: "#ff2a6d" },
      { name: "Emerald", hex: "#7bd389" },
      { name: "Amber", hex: "#fabd2f" },
      { name: "Coral", hex: "#ff7a45" },
    ];
    const bgSwatches = presetsApi?.BG_SWATCHES || [
      { name: "Obsidian", hex: "#08080a" },
      { name: "Midnight Navy", hex: "#0a1026" },
      { name: "Deep Plum", hex: "#1a0e24" },
      { name: "Dark Rose", hex: "#2b1020" },
      { name: "Rose Pink", hex: "#f4a9c8" },
      { name: "Blush Pink", hex: "#ffd6e7" },
      { name: "Warm Cream", hex: "#f7f1e5" },
      { name: "Pure Black", hex: "#000000" },
    ];
    const ribbonSwatches = presetsApi?.RIBBON_SWATCHES || [
      { name: "Crisp White", hex: "#ffffff" },
      { name: "Soft Pink", hex: "#ff7eb6" },
      { name: "Hot Pink", hex: "#ff2a6d" },
      { name: "Cyan", hex: "#4cc9f0" },
      { name: "Violet", hex: "#a855f7" },
      { name: "Blue", hex: "#5b8cff" },
      { name: "Gold", hex: "#fbbf24" },
      { name: "Mint", hex: "#7bd389" },
    ];

    const normalizeHexInput = (val) => {
      const raw = String(val || "").trim().replace(/^#/, "");
      if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toLowerCase()}`;
      if (/^[0-9a-f]{3}$/i.test(raw)) {
        return `#${raw
          .split("")
          .map((c) => c + c)
          .join("")
          .toLowerCase()}`;
      }
      return null;
    };

    const colorsSection = document.createElement("div");
    colorsSection.className = "agy-colors-section";

    const colorsHead = document.createElement("div");
    colorsHead.className = "agy-colors-head";
    const colorsTitle = document.createElement("span");
    colorsTitle.className = "agy-colors-title";
    colorsTitle.textContent = "Colors";
    colorsHead.appendChild(colorsTitle);

    const hasAnyColorOverride = Boolean(
      themeCfg.accentOverride || themeCfg.bgOverride || themeCfg.ribbonOverride
    );
    if (hasAnyColorOverride) {
      const resetAllBtn = document.createElement("button");
      resetAllBtn.type = "button";
      resetAllBtn.className = "agy-bg-seg-btn agy-color-reset";
      resetAllBtn.textContent = "Reset all";
      resetAllBtn.addEventListener("click", () => {
        const cur = loadCustomTheme();
        saveAndApplyCustomTheme({
          ...cur,
          accentOverride: "",
          bgOverride: "",
          ribbonOverride: "",
        });
        renderAppearancePanel(panel);
      });
      colorsHead.appendChild(resetAllBtn);
    }
    colorsSection.appendChild(colorsHead);

    const buildColorRow = ({ role, label, activeHex, isOverridden, swatches, onApply, onReset }) => {
      const row = document.createElement("div");
      row.className = "agy-color-row";
      row.dataset.colorRole = role;

      const lbl = document.createElement("span");
      lbl.className = "agy-color-label";
      lbl.textContent = label;

      const controls = document.createElement("div");
      controls.className = "agy-color-controls";

      const swatchWrap = document.createElement("div");
      swatchWrap.className = "agy-color-swatches";
      const dotButtons = [];

      const pickerWrap = document.createElement("div");
      pickerWrap.className = "agy-color-picker-wrap";

      const swatchBtn = document.createElement("span");
      swatchBtn.className = "agy-color-swatch-btn";
      swatchBtn.title = `Pick ${label.toLowerCase()} color`;
      swatchBtn.style.backgroundColor = activeHex;

      const nativePicker = document.createElement("input");
      nativePicker.type = "color";
      nativePicker.className = "agy-color-native-input";
      nativePicker.setAttribute("aria-label", `${label} color picker`);
      nativePicker.dataset.colorPicker = role;
      nativePicker.value = /^#[0-9a-f]{6}$/i.test(activeHex) ? activeHex : "#ffffff";
      swatchBtn.appendChild(nativePicker);

      const hexInput = document.createElement("input");
      hexInput.type = "text";
      hexInput.className = "agy-color-hex-input";
      hexInput.setAttribute("aria-label", `${label} hex color`);
      hexInput.dataset.colorHex = role;
      hexInput.maxLength = 7;
      hexInput.spellcheck = false;
      hexInput.value = activeHex;

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "agy-bg-seg-btn agy-color-reset";
      resetBtn.dataset.colorReset = role;
      resetBtn.textContent = "Reset";
      resetBtn.style.display = isOverridden ? "" : "none";

      const syncRowVisuals = (hex, overridden) => {
        swatchBtn.style.backgroundColor = hex;
        if (nativePicker.value.toLowerCase() !== hex) nativePicker.value = hex;
        if (document.activeElement !== hexInput) hexInput.value = hex;
        for (const d of dotButtons) {
          d.classList.toggle("is-active", d.dataset.swatchHex === hex);
        }
        resetBtn.style.display = overridden ? "" : "none";
      };

      for (const sw of swatches) {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = `agy-color-swatch${activeHex === sw.hex.toLowerCase() ? " is-active" : ""}`;
        dot.title = sw.name;
        dot.setAttribute("aria-label", `${label} ${sw.name}`);
        dot.dataset.swatchRole = role;
        dot.dataset.swatchHex = sw.hex.toLowerCase();
        dot.style.backgroundColor = sw.hex;
        dot.addEventListener("click", () => {
          const clean = sw.hex.toLowerCase();
          onApply(clean);
          syncRowVisuals(clean, true);
        });
        dotButtons.push(dot);
        swatchWrap.appendChild(dot);
      }

      nativePicker.addEventListener("input", () => {
        const clean = nativePicker.value.toLowerCase();
        onApply(clean);
        syncRowVisuals(clean, true);
      });

      hexInput.addEventListener("input", () => {
        const clean = normalizeHexInput(hexInput.value);
        if (!clean) return;
        onApply(clean);
        swatchBtn.style.backgroundColor = clean;
        nativePicker.value = clean;
        for (const d of dotButtons) {
          d.classList.toggle("is-active", d.dataset.swatchHex === clean);
        }
        resetBtn.style.display = "";
      });

      hexInput.addEventListener("blur", () => {
        const clean = normalizeHexInput(hexInput.value);
        if (clean) {
          hexInput.value = clean;
        } else {
          hexInput.value = nativePicker.value.toLowerCase();
        }
      });

      hexInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          hexInput.blur();
        }
      });

      resetBtn.addEventListener("click", () => {
        onReset();
        renderAppearancePanel(panel);
      });

      pickerWrap.appendChild(swatchBtn);
      pickerWrap.appendChild(hexInput);
      controls.appendChild(swatchWrap);
      controls.appendChild(pickerWrap);
      controls.appendChild(resetBtn);

      row.appendChild(lbl);
      row.appendChild(controls);
      return row;
    };

    const activeAccent = (themeCfg.accentOverride || activeTokens.accent || "#f4f5f6").toLowerCase();
    const activeBg = (themeCfg.bgOverride || activeTokens.bg || activeTokens.background || "#08080a").toLowerCase();
    const activeRibbon = (themeCfg.ribbonOverride || activeTokens.ribbon || activeAccent || "#ffffff").toLowerCase();

    colorsSection.appendChild(
      buildColorRow({
        role: "accent",
        label: "Accent",
        activeHex: activeAccent,
        isOverridden: Boolean(themeCfg.accentOverride),
        swatches: accentSwatches,
        onApply: (hex) => {
          const cur = loadCustomTheme();
          const next = { ...cur, accentOverride: hex };
          if (next.name === "custom") next.customAccent = hex;
          saveAndApplyCustomTheme(next);
        },
        onReset: () => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, accentOverride: "" });
        },
      })
    );

    colorsSection.appendChild(
      buildColorRow({
        role: "bg",
        label: "Background",
        activeHex: activeBg,
        isOverridden: Boolean(themeCfg.bgOverride),
        swatches: bgSwatches,
        onApply: (hex) => {
          const cur = loadCustomTheme();
          const next = { ...cur, bgOverride: hex };
          if (next.name === "custom") next.customBg = hex;
          saveAndApplyCustomTheme(next);
        },
        onReset: () => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, bgOverride: "" });
        },
      })
    );

    colorsSection.appendChild(
      buildColorRow({
        role: "ribbon",
        label: "Ribbon / Shader",
        activeHex: activeRibbon,
        isOverridden: Boolean(themeCfg.ribbonOverride),
        swatches: ribbonSwatches,
        onApply: (hex) => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, ribbonOverride: hex });
        },
        onReset: () => {
          const cur = loadCustomTheme();
          saveAndApplyCustomTheme({ ...cur, ribbonOverride: "" });
        },
      })
    );

    panel.appendChild(colorsSection);

    if (!engine || !cfg) return;

    // 2. Compact Background & 63 Shaders Picker (with visual previews on every tile)
    const bgHead = document.createElement("div");
    bgHead.className = "agy-ap-head agy-ap-head-bg";
    const bgTitleWrap = document.createElement("div");
    bgTitleWrap.className = "agy-bg-title-wrap";
    const bgTitle = document.createElement("div");
    bgTitle.className = "agy-bg-title";
    bgTitle.textContent = "Background";
    bgTitleWrap.appendChild(bgTitle);

    const wallActions = document.createElement("div");
    wallActions.className = "agy-bg-inline";

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*,video/*";
    fileInput.style.display = "none";
    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (String(file.type || "").startsWith("video/")) {
        engine.setConfig({ id: "custom-wallpaper", customMediaUrl: URL.createObjectURL(file), customMediaType: "video" });
        renderAppearancePanel(panel);
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            engine.setConfig({ id: "custom-wallpaper", customMediaUrl: reader.result, customMediaType: "image" });
            renderAppearancePanel(panel);
          }
        };
        reader.readAsDataURL(file);
      }
    });

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "agy-bg-seg-btn is-active";
    uploadBtn.textContent = "Upload";
    uploadBtn.addEventListener("click", () => fileInput.click());

    const glassLbl = document.createElement("label");
    glassLbl.className = "agy-bg-check";
    const glassCb = document.createElement("input");
    glassCb.type = "checkbox";
    glassCb.checked = cfg.panelGlass !== false;
    glassCb.addEventListener("change", () => {
      engine.setConfig({ panelGlass: glassCb.checked });
    });
    glassLbl.appendChild(glassCb);
    glassLbl.appendChild(document.createTextNode("Glass"));

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "agy-bg-seg-btn";
    clearBtn.textContent = "Reset";
    clearBtn.style.display = cfg.id === "none" ? "none" : "";
    clearBtn.addEventListener("click", () => {
      engine.setConfig({ id: "none", customMediaUrl: "" });
      renderAppearancePanel(panel);
    });

    wallActions.appendChild(fileInput);
    wallActions.appendChild(uploadBtn);
    wallActions.appendChild(glassLbl);
    wallActions.appendChild(clearBtn);

    bgHead.appendChild(bgTitleWrap);
    bgHead.appendChild(wallActions);
    panel.appendChild(bgHead);

    const pointerRow = document.createElement("div");
    pointerRow.className = "agy-bg-row agy-bg-pointer-row";
    const pointerLbl = document.createElement("span");
    pointerLbl.className = "agy-bg-pointer-label";
    pointerLbl.textContent = "Pointer";
    const pointerSeg = document.createElement("div");
    pointerSeg.className = "agy-bg-seg";
    const curPointerMode = cfg.pointerMode || "subtle";
    const pointerModes = [
      ["off", "Off"],
      ["subtle", "Subtle"],
      ["normal", "Normal"],
      ["reactive", "Reactive"],
    ];
    for (const [modeKey, modeLabel] of pointerModes) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `agy-bg-seg-btn${curPointerMode === modeKey ? " is-active" : ""}`;
      btn.dataset.pointerMode = modeKey;
      btn.textContent = modeLabel;
      btn.addEventListener("click", () => {
        engine.setConfig({ pointerMode: modeKey });
        for (const el of pointerSeg.querySelectorAll(".agy-bg-seg-btn")) {
          el.classList.toggle("is-active", el.dataset.pointerMode === modeKey);
        }
      });
      pointerSeg.appendChild(btn);
    }
    pointerRow.appendChild(pointerLbl);
    pointerRow.appendChild(pointerSeg);
    panel.appendChild(pointerRow);

    const urlRow = document.createElement("div");
    urlRow.className = "agy-ap-inputs";
    const urlInput = document.createElement("input");
    urlInput.type = "text";
    urlInput.className = "agy-bg-input";
    urlInput.placeholder = "Wallpaper image/GIF/video URL...";
    urlInput.value = cfg.customMediaUrl && !cfg.customMediaUrl.startsWith("data:") ? cfg.customMediaUrl : "";
    urlInput.addEventListener("change", () => {
      const val = urlInput.value.trim();
      if (!val) return;
      const isVid = /\.(mp4|webm|ogg|mov)(\?|$)/i.test(val);
      engine.setConfig({ id: "custom-wallpaper", customMediaUrl: val, customMediaType: isVid ? "video" : "image" });
      renderAppearancePanel(panel);
    });

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "agy-bg-input";
    searchInput.placeholder = `Search ${engine.OPTIONS.length} shaders...`;
    searchInput.value = bgSearchQuery;

    urlRow.appendChild(urlInput);
    urlRow.appendChild(searchInput);
    panel.appendChild(urlRow);

    const grid = document.createElement("div");
    grid.className = "agy-bg-grid agy-bg-grid-compact";
    function populateBgGrid(query) {
      grid.innerHTML = "";
      const q = String(query || "").trim().toLowerCase();
      const curCfg = engine.getConfig();
      for (const opt of engine.OPTIONS) {
        if (q && !opt.title.toLowerCase().includes(q) && !opt.id.includes(q)) continue;
        const card = document.createElement("button");
        card.type = "button";
        card.className = `agy-bg-card${curCfg.id === opt.id ? " is-selected" : ""}`;
        card.dataset.bgId = opt.id;
        card.title = opt.description;

        const swatch = document.createElement("div");
        swatch.className = "agy-bg-preview";
        swatch.style.background = getBgPreviewStyle(opt, curCfg);
        card.appendChild(swatch);

        const nameEl = document.createElement("div");
        nameEl.className = "agy-bg-card-title";
        nameEl.textContent = opt.id === "custom-wallpaper" ? "Custom Wallpaper" : opt.title;
        card.appendChild(nameEl);

        card.addEventListener("click", () => {
          if (opt.id !== "none") {
            ensureCustomThemeModEnabled();
          }
          engine.setConfig({ id: opt.id });
          clearBtn.style.display = opt.id === "none" ? "none" : "";
          for (const el of grid.querySelectorAll(".agy-bg-card")) {
            el.classList.toggle("is-selected", el.dataset.bgId === opt.id);
          }
        });
        grid.appendChild(card);
      }
    }
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        bgSearchQuery = searchInput.value;
        populateBgGrid(bgSearchQuery);
      });
    }
    populateBgGrid(bgSearchQuery);
    panel.appendChild(grid);

    // 3. Collapsible "More options" so the main Appearance view stays compact
    const more = document.createElement("details");
    more.className = "agy-bg-more";
    const summary = document.createElement("summary");
    summary.textContent = "More options (dim, blur, performance)";
    more.appendChild(summary);

    const moreBody = document.createElement("div");
    moreBody.className = "agy-bg-controls";

    const dimRow = document.createElement("div");
    dimRow.className = "agy-bg-row";
    const dimLbl = document.createElement("span");
    dimLbl.textContent = `Dim (${Math.round(cfg.dim * 100)}%)`;
    const dimRange = document.createElement("input");
    dimRange.type = "range";
    dimRange.min = "0";
    dimRange.max = "90";
    dimRange.value = String(Math.round(cfg.dim * 100));
    dimRange.className = "agy-bg-range";
    dimRange.addEventListener("input", () => {
      const val = Number(dimRange.value) / 100;
      dimLbl.textContent = `Dim (${Math.round(val * 100)}%)`;
      engine.setConfig({ dim: val, dimExplicit: true });
    });
    dimRow.appendChild(dimLbl);
    dimRow.appendChild(dimRange);
    moreBody.appendChild(dimRow);

    const blurRow = document.createElement("div");
    blurRow.className = "agy-bg-row";
    const blurLbl = document.createElement("span");
    blurLbl.textContent = `Blur (${Math.round(cfg.panelBlur)}px)`;
    const blurRange = document.createElement("input");
    blurRange.type = "range";
    blurRange.min = "0";
    blurRange.max = "24";
    blurRange.value = String(Math.round(cfg.panelBlur));
    blurRange.className = "agy-bg-range";
    blurRange.addEventListener("input", () => {
      const val = Number(blurRange.value);
      blurLbl.textContent = `Blur (${val}px)`;
      engine.setConfig({ panelBlur: val });
    });
    blurRow.appendChild(blurLbl);
    blurRow.appendChild(blurRange);
    moreBody.appendChild(blurRow);

    const tierRow = document.createElement("div");
    tierRow.className = "agy-bg-row";
    const tierLbl = document.createElement("span");
    tierLbl.textContent = "Performance";
    const tierBtns = document.createElement("div");
    tierBtns.className = "agy-bg-seg";
    for (const [tierKey, tierMeta] of Object.entries(engine.TIERS)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `agy-bg-seg-btn${cfg.tier === tierKey ? " is-active" : ""}`;
      b.dataset.tierKey = tierKey;
      b.textContent = `${tierMeta.label}`;
      b.addEventListener("click", () => {
        engine.setConfig({ tier: tierKey });
        for (const el of tierBtns.querySelectorAll(".agy-bg-seg-btn")) {
          el.classList.toggle("is-active", el.dataset.tierKey === tierKey);
        }
      });
      tierBtns.appendChild(b);
    }
    tierRow.appendChild(tierLbl);
    tierRow.appendChild(tierBtns);
    moreBody.appendChild(tierRow);

    more.appendChild(moreBody);
    panel.appendChild(more);
  }

  const APPEARANCE_MODAL_BACKDROP_ID = "agy-appearance-modal-backdrop";

  function closeAppearanceModal() {
    const bd = document.getElementById(APPEARANCE_MODAL_BACKDROP_ID);
    if (bd) bd.remove();
  }

  function openAppearanceModal() {
    closeAppearanceModal();
    const info = findSettingsNavInfo();
    const appBtn = info?.siblingBtns?.find((b) => (b.textContent || "").trim().toLowerCase() === "appearance");
    if (appBtn) {
      appBtn.click();
    }
  }

  function findNativeSettingsHeaderBlock(contentPane, exactTitles) {
    const wanted = new Set(exactTitles.map((t) => String(t || "").trim().toLowerCase()));
    const isIgnored = (el) =>
      Boolean(
        el.closest(`#${APPEARANCE_PANEL_ID}`) ||
          el.closest(`#${MODELS_PERSONA_PANEL_ID}`) ||
          el.closest(`#${ACCOUNTS_VIEW_ID}`) ||
          el.closest(`#${MODS_VIEW_ID}`)
      );

    let headingEl = null;
    for (const el of contentPane.querySelectorAll("h1, h2, h3, [role='heading']")) {
      if (!(el instanceof HTMLElement) || isIgnored(el)) continue;
      const txt = (el.textContent || "").trim().toLowerCase();
      if (wanted.has(txt)) {
        headingEl = el;
        break;
      }
    }
    if (!headingEl) {
      for (const el of contentPane.querySelectorAll("div, span, p")) {
        if (!(el instanceof HTMLElement) || isIgnored(el)) continue;
        if (el.childElementCount > 0) continue;
        const txt = (el.textContent || "").trim().toLowerCase();
        if (wanted.has(txt)) {
          headingEl = el;
          break;
        }
      }
    }
    if (!headingEl) return null;

    let headerBlock = headingEl;
    let cur = headingEl;
    while (cur.parentElement && cur.parentElement !== contentPane && contentPane.contains(cur.parentElement)) {
      const parent = cur.parentElement;
      const siblings = Array.from(parent.children).filter(
        (c) =>
          c instanceof HTMLElement &&
          c.id !== APPEARANCE_PANEL_ID &&
          c.id !== ACCOUNTS_VIEW_ID &&
          c.id !== MODS_VIEW_ID
      );
      if (siblings.length >= 2) {
        const nonHeadingSiblings = siblings.filter((s) => s !== cur);
        const parentHasCards = nonHeadingSiblings.some((s) => {
          const h = typeof s.getBoundingClientRect === "function" ? s.getBoundingClientRect().height : 0;
          return h > 72 || Boolean(s.querySelector("button, input, select, [role='switch'], [role='radiogroup']"));
        });
        if (parentHasCards) {
          headerBlock = cur;
          const next = cur.nextElementSibling;
          if (
            next instanceof HTMLElement &&
            next.id !== APPEARANCE_PANEL_ID &&
            !next.querySelector("button, input, select, [role='switch'], [role='radiogroup']") &&
            (typeof next.getBoundingClientRect === "function" ? next.getBoundingClientRect().height : 0) <= 56 &&
            (next.textContent || "").trim().length > 0 &&
            (next.textContent || "").trim().length < 180
          ) {
            headerBlock = next;
          }
          return headerBlock;
        }
      }
      cur = parent;
      headerBlock = cur;
    }
    const nextDirect = headerBlock.nextElementSibling;
    if (
      nextDirect instanceof HTMLElement &&
      nextDirect.id !== APPEARANCE_PANEL_ID &&
      !nextDirect.querySelector("button, input, select, [role='switch'], [role='radiogroup']") &&
      (typeof nextDirect.getBoundingClientRect === "function" ? nextDirect.getBoundingClientRect().height : 0) <= 56 &&
      (nextDirect.textContent || "").trim().length > 0 &&
      (nextDirect.textContent || "").trim().length < 180
    ) {
      headerBlock = nextDirect;
    }
    return headerBlock;
  }

  function insertPanelIntoNativeSettingsColumn(contentPane, panel, exactTitles) {
    const headerBlock = findNativeSettingsHeaderBlock(contentPane, exactTitles);
    if (headerBlock && headerBlock.parentElement && contentPane.contains(headerBlock)) {
      panel.removeAttribute("data-agy-prepended");
      headerBlock.insertAdjacentElement("afterend", panel);
      return true;
    }

    let container = contentPane;
    for (let d = 0; d < 4; d += 1) {
      const elChildren = Array.from(container.children).filter(
        (c) => c instanceof HTMLElement && c.id !== panel.id && c.tagName !== "BUTTON"
      );
      if (elChildren.length === 1 && elChildren[0].children.length >= 1) {
        container = elChildren[0];
        continue;
      }
      break;
    }
    panel.setAttribute("data-agy-prepended", "1");
    container.prepend(panel);
    return false;
  }

  const MODELS_PERSONA_PANEL_ID = "agy-models-persona-panel";
  const MODELS_HEADER_TITLES = ["models & usage", "models and usage", "models"];

  function isModelsNavLabel(label) {
    const clean = String(label || "").trim().toLowerCase();
    if (!clean) return false;
    return (
      clean === "models" ||
      clean === "models & usage" ||
      clean === "models and usage" ||
      clean.startsWith("models ") ||
      clean.startsWith("models&")
    );
  }

  function removeModelsPersonaPanel() {
    if (typeof document === "undefined") return;
    const panels = document.querySelectorAll?.(`#${MODELS_PERSONA_PANEL_ID}`) || [];
    for (const p of panels) p.remove();
    const strayCards = document.querySelectorAll?.('[data-agy-sysprompt-card="1"]') || [];
    for (const c of strayCards) c.remove();
  }

  function isModelsPaneActive(info) {
    if (!info || !info.contentPane || accountsTabActive || modsTabActive || mmTabActive) return false;
    if (
      lastClickedSettingsTab === "mods" ||
      lastClickedSettingsTab === "accounts" ||
      lastClickedSettingsTab === "multi-monitor"
    ) {
      return false;
    }
    const pane = info.contentPane;
    if (
      pane.id === MODS_VIEW_ID ||
      pane.id === ACCOUNTS_VIEW_ID ||
      pane.id === MM_VIEW_ID ||
      pane.closest?.(`#${MODS_VIEW_ID}, #${ACCOUNTS_VIEW_ID}, #${MM_VIEW_ID}`)
    ) {
      return false;
    }
    const modsView = typeof document !== "undefined" ? document.getElementById(MODS_VIEW_ID) : null;
    if (modsView && !modsView.hidden && modsView.style?.display !== "none") {
      return false;
    }
    const modBtn = info.siblingBtns?.find((b) => isModelsNavLabel(getCleanNavButtonLabel(b)));
    if (!modBtn) return false;
    const hasExplicitActiveAttr = (b) => {
      if (!b) return false;
      if (
        b.getAttribute("aria-selected") === "true" ||
        b.getAttribute("data-state") === "active" ||
        b.getAttribute("aria-current") === "page" ||
        b.getAttribute("data-active") === "true"
      ) {
        return true;
      }
      const cls = String(b.className || "").toLowerCase();
      return /\b(active|selected)\b/.test(cls);
    };
    const otherExplicitlyActive = (info.siblingBtns || []).some(
      (b) => b !== modBtn && hasExplicitActiveAttr(b)
    );
    if (otherExplicitlyActive) return false;
    if (hasExplicitActiveAttr(modBtn)) return true;
    if (isModelsNavLabel(lastClickedSettingsTab)) return true;
    return Boolean(findNativeSettingsHeaderBlock(info.contentPane, MODELS_HEADER_TITLES));
  }

  function syncModelsPersonaPanel(info) {
    // Always purge any system prompt / OpenCode card that landed inside Mods or outside Models & Usage.
    const modsView = typeof document !== "undefined" ? document.getElementById(MODS_VIEW_ID) : null;
    if (modsView) {
      for (const stray of modsView.querySelectorAll?.(`#${MODELS_PERSONA_PANEL_ID}, [data-agy-sysprompt-card="1"], [data-agy-opencode-free-card="1"]`) || []) {
        stray.remove();
      }
    }
    const existing = document.getElementById(MODELS_PERSONA_PANEL_ID);
    if (!info || !info.contentPane || !isModelsPaneActive(info)) {
      removeModelsPersonaPanel();
      return;
    }
    if (existing && info.contentPane.contains(existing)) {
      const allCards = Array.from(document.querySelectorAll?.('[data-agy-sysprompt-card="1"]') || []);
      for (const c of allCards) {
        if (!existing.contains(c)) c.remove();
      }
      const insideCards = Array.from(existing.querySelectorAll?.('[data-agy-sysprompt-card="1"]') || []);
      for (let i = 1; i < insideCards.length; i += 1) {
        insideCards[i].remove();
      }
      const allOcCards = Array.from(document.querySelectorAll?.('[data-agy-opencode-free-card="1"]') || []);
      for (const c of allOcCards) {
        if (!existing.contains(c)) c.remove();
      }
      if (typeof buildOpencodeFreeModelsCard === "function" && !existing.querySelector?.('[data-agy-opencode-free-card="1"]')) {
        const ocCard = buildOpencodeFreeModelsCard();
        const sysCard = existing.querySelector?.('[data-agy-sysprompt-card="1"]');
        if (sysCard && sysCard.parentElement === existing) {
          existing.insertBefore(ocCard, sysCard);
        } else {
          existing.appendChild(ocCard);
        }
      }
      if (typeof buildFreebuffModelsCard === "function" && !existing.querySelector?.('[data-agy-freebuff-card="1"]')) {
        const fbCard = buildFreebuffModelsCard();
        const sysCard = existing.querySelector?.('[data-agy-sysprompt-card="1"]');
        if (sysCard && sysCard.parentElement === existing) {
          existing.insertBefore(fbCard, sysCard);
        } else {
          existing.appendChild(fbCard);
        }
      }
      if (typeof buildChatGptModelsCard === "function" && !existing.querySelector?.('[data-agy-chatgpt-card="1"]')) {
        const cgCard = buildChatGptModelsCard();
        const sysCard = existing.querySelector?.('[data-agy-sysprompt-card="1"]');
        if (sysCard && sysCard.parentElement === existing) {
          existing.insertBefore(cgCard, sysCard);
        } else {
          existing.appendChild(cgCard);
        }
      }
      stampSettingsHost(info.contentPane, "panel");
      return;
    }
    removeModelsPersonaPanel();
    const panel = document.createElement("div");
    panel.id = MODELS_PERSONA_PANEL_ID;
    if (isModEnabled("personaMod")) {
      panel.appendChild(buildPersonaModCard());
    }
    if (typeof buildOpencodeFreeModelsCard === "function") {
      panel.appendChild(buildOpencodeFreeModelsCard());
    }
    if (typeof buildFreebuffModelsCard === "function") {
      panel.appendChild(buildFreebuffModelsCard());
    }
    if (typeof buildChatGptModelsCard === "function") {
      panel.appendChild(buildChatGptModelsCard());
    }
    panel.appendChild(buildSystemPromptsCard());
    insertPanelIntoNativeSettingsColumn(info.contentPane, panel, MODELS_HEADER_TITLES);
    stampSettingsHost(info.contentPane, "panel");
  }

  function syncAppearancePanel(info) {
    const existing = document.getElementById(APPEARANCE_PANEL_ID);
    if (!info || !info.contentPane || !isAppearancePaneActive(info)) {
      if (existing) existing.remove();
      return;
    }
    if (existing && info.contentPane.contains(existing)) {
      if (existing.getAttribute("data-agy-prepended") === "1") {
        const headerBlock = findNativeSettingsHeaderBlock(info.contentPane, ["appearance"]);
        if (headerBlock && headerBlock.parentElement) {
          existing.removeAttribute("data-agy-prepended");
          headerBlock.insertAdjacentElement("afterend", existing);
        }
      }
      stampSettingsHost(info.contentPane, "panel");
      return;
    }
    if (existing) existing.remove();
    const panel = document.createElement("div");
    panel.id = APPEARANCE_PANEL_ID;
    insertPanelIntoNativeSettingsColumn(info.contentPane, panel, ["appearance"]);
    stampSettingsHost(info.contentPane, "panel");
    renderAppearancePanel(panel);
  }

  function removeInjectedAccountsTab() {
    const existingTab = document.getElementById(SETTINGS_TAB_ID);
    if (!existingTab) return;
    const wrapper = existingTab.closest("[data-agy-tab-wrapper='1']");
    if (wrapper) wrapper.remove();
    else existingTab.remove();
  }

  function buildClonedAccountsNavItem(info) {
    const sampleItem = info.sampleItemNode || info.inactiveSampleBtn;
    if (!sampleItem) {
      const fallback = document.createElement("button");
      fallback.id = SETTINGS_TAB_ID;
      fallback.type = "button";
      fallback.textContent = "Accounts";
      return { itemNode: fallback, tabBtn: fallback };
    }

    const clonedItem = sampleItem.cloneNode(true);
    let tabBtn = clonedItem;
    if (sampleItem !== info.inactiveSampleBtn) {
      clonedItem.setAttribute("data-agy-tab-wrapper", "1");
      const innerBtn = clonedItem.querySelector("button, [role='tab'], a, [role='button']");
      if (innerBtn instanceof HTMLElement) {
        tabBtn = innerBtn;
      }
    }

    tabBtn.id = SETTINGS_TAB_ID;
    if (tabBtn.tagName === "BUTTON") {
      tabBtn.setAttribute("type", "button");
    }
    tabBtn.removeAttribute("aria-selected");
    tabBtn.removeAttribute("aria-current");
    tabBtn.removeAttribute("data-state");
    tabBtn.removeAttribute("data-active");
    tabBtn.removeAttribute("data-agy-bound-tab-reset");
    tabBtn.setAttribute("data-agy-tab-active", accountsTabActive ? "true" : "false");

    // Replace the cloned label text and icon in-place so exact typography/padding/alignment is preserved.
    applyClonedNavLabelAndIcon(
      tabBtn,
      "Accounts",
      '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>' +
        '<circle cx="9" cy="7" r="4"/>' +
        '<path d="M22 21v-2a4 4 0 0 0-3-3.87"/>' +
        '<path d="M16 3.13a4 4 0 0 1 0 7.75"/>'
    );

    return { itemNode: clonedItem, tabBtn };
  }

  function ensureSettingsAccountsTab(allowFullDocScan = true) {
    if (
      !allowFullDocScan &&
      accountsTabActive &&
      document.getElementById(ACCOUNTS_VIEW_ID)?.isConnected &&
      document.getElementById(SETTINGS_TAB_ID)?.isConnected
    ) {
      return;
    }
    const info = findSettingsNavInfo(allowFullDocScan);
    const existingTab = document.getElementById(SETTINGS_TAB_ID);
    const legacyBgTab = document.getElementById("agy-settings-backgrounds-tab");
    if (legacyBgTab) legacyBgTab.remove();
    const legacyBgView = document.getElementById("agy-settings-backgrounds-view");
    if (legacyBgView) legacyBgView.remove();
    closeAppearanceModal();

    if (!info) {
      if (!allowFullDocScan && document.getElementById(SETTINGS_MODS_TAB_ID)?.isConnected) {
        return;
      }
      lastClickedSettingsTab = "";
      removeInjectedAccountsTab();
      const ap = document.getElementById(APPEARANCE_PANEL_ID);
      if (ap) ap.remove();
      removeModelsPersonaPanel();
      if (accountsTabActive) hideAccountsView();
      if (modsTabActive) hideModsView();
      if (mmTabActive) hideMultiMonitorView();
      return;
    }

    if (!isModEnabled("accountSwitcher")) {
      if (existingTab) removeInjectedAccountsTab();
      if (accountsTabActive) hideAccountsView();
    } else if (!existingTab || !info.listContainer?.contains(existingTab)) {
      if (existingTab) removeInjectedAccountsTab();
      const { itemNode, tabBtn } = buildClonedAccountsNavItem(info);
      tabBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        lastClickedSettingsTab = "accounts";
        for (const sib of info.siblingBtns) {
          if (sib === tabBtn) continue;
          sib.setAttribute("aria-selected", "false");
          sib.removeAttribute("aria-current");
          sib.classList.remove("is-active");
        }
        const latest = findSettingsNavInfo() || info;
        showAccountsView(latest);
        syncAppearancePanel(latest);
        syncModelsPersonaPanel(latest);
      });
      if (info.insertAfterBtn && info.insertAfterBtn.parentElement === info.listContainer) {
        info.insertAfterBtn.insertAdjacentElement("afterend", itemNode);
      } else if (info.listContainer) {
        info.listContainer.appendChild(itemNode);
      }
    }

    // Also inject the Mods tab right after Accounts so every patch can be toggled live.
    const existingModsTab = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (!existingModsTab || !info.listContainer?.contains(existingModsTab)) {
      if (existingModsTab) existingModsTab.remove();
      const modsItemNode = info.sampleItemNode.cloneNode(true);
      const modsBtn =
        modsItemNode.matches("button, [role='tab'], a, [role='button']")
          ? modsItemNode
          : modsItemNode.querySelector("button, [role='tab'], a, [role='button']") || modsItemNode;
      modsBtn.id = SETTINGS_MODS_TAB_ID;
      modsBtn.setAttribute("data-agy-tab-active", modsTabActive ? "true" : "false");
      modsBtn.removeAttribute("aria-current");
      modsBtn.setAttribute("aria-selected", "false");
      modsBtn.classList.remove("is-active");
      applyClonedNavLabelAndIcon(
        modsBtn,
        "Mods",
        '<line x1="4" y1="6" x2="14" y2="6"/>' +
          '<line x1="18" y1="6" x2="20" y2="6"/>' +
          '<circle cx="16" cy="6" r="2"/>' +
          '<line x1="4" y1="12" x2="6" y2="12"/>' +
          '<line x1="10" y1="12" x2="20" y2="12"/>' +
          '<circle cx="8" cy="12" r="2"/>' +
          '<line x1="4" y1="18" x2="12" y2="18"/>' +
          '<line x1="16" y1="18" x2="20" y2="18"/>' +
          '<circle cx="14" cy="18" r="2"/>'
      );
      modsBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        lastClickedSettingsTab = "mods";
        for (const sib of info.siblingBtns) {
          if (sib === modsBtn) continue;
          sib.setAttribute("aria-selected", "false");
          sib.removeAttribute("aria-current");
          sib.classList.remove("is-active");
        }
        const latest = findSettingsNavInfo() || info;
        showModsView(latest);
        syncAppearancePanel(latest);
        syncModelsPersonaPanel(latest);
      });
      const acctEl = document.getElementById(SETTINGS_TAB_ID);
      const acctItem = acctEl?.closest("li, div") && acctEl.parentElement === info.listContainer ? acctEl : acctEl?.parentElement;
      if (acctItem && acctItem.parentElement === info.listContainer) {
        acctItem.insertAdjacentElement("afterend", modsItemNode);
      } else if (info.insertAfterBtn && info.insertAfterBtn.parentElement === info.listContainer) {
        info.insertAfterBtn.insertAdjacentElement("afterend", modsItemNode);
      } else if (info.listContainer) {
        info.listContainer.appendChild(modsItemNode);
      }
    }
    // Also inject the Multi-Monitor tab right after Mods.
    const existingMmTab = document.getElementById(SETTINGS_MM_TAB_ID);
    if (!isModEnabled("multiMonitor")) {
      if (existingMmTab) existingMmTab.remove();
      if (mmTabActive) hideMultiMonitorView();
    } else if (!existingMmTab || !info.listContainer?.contains(existingMmTab)) {
      if (existingMmTab) existingMmTab.remove();
      const mmItemNode = info.sampleItemNode.cloneNode(true);
      const mmBtn =
        mmItemNode.matches("button, [role='tab'], a, [role='button']")
          ? mmItemNode
          : mmItemNode.querySelector("button, [role='tab'], a, [role='button']") || mmItemNode;
      mmBtn.id = SETTINGS_MM_TAB_ID;
      mmBtn.setAttribute("data-agy-tab-active", mmTabActive ? "true" : "false");
      mmBtn.removeAttribute("aria-current");
      mmBtn.setAttribute("aria-selected", "false");
      mmBtn.classList.remove("is-active");
      applyClonedNavLabelAndIcon(
        mmBtn,
        "Multi-Monitor",
        '<rect x="2" y="4" width="9" height="12" rx="1.5"/>' +
          '<rect x="13" y="4" width="9" height="12" rx="1.5"/>' +
          '<path d="M5 20h3M16 20h3M11 10h2"/>'
      );
      mmBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        lastClickedSettingsTab = "multi-monitor";
        for (const sib of info.siblingBtns) {
          if (sib === mmBtn) continue;
          sib.setAttribute("aria-selected", "false");
          sib.removeAttribute("aria-current");
          sib.classList.remove("is-active");
        }
        const latest = findSettingsNavInfo() || info;
        showMultiMonitorView(latest);
        syncAppearancePanel(latest);
        syncModelsPersonaPanel(latest);
      });
      const modsEl = document.getElementById(SETTINGS_MODS_TAB_ID);
      const modsItem = modsEl?.closest("li, div") && modsEl.parentElement === info.listContainer ? modsEl : modsEl?.parentElement;
      if (modsItem && modsItem.parentElement === info.listContainer) {
        modsItem.insertAdjacentElement("afterend", mmItemNode);
      } else if (info.insertAfterBtn && info.insertAfterBtn.parentElement === info.listContainer) {
        info.insertAfterBtn.insertAdjacentElement("afterend", mmItemNode);
      } else if (info.listContainer) {
        info.listContainer.appendChild(mmItemNode);
      }
    }
    const mountedMmTab = document.getElementById(SETTINGS_MM_TAB_ID);
    if (mountedMmTab) {
      mountedMmTab.setAttribute("data-agy-tab-active", mmTabActive ? "true" : "false");
    }
    const mountedModsTab = document.getElementById(SETTINGS_MODS_TAB_ID);
    if (mountedModsTab) {
      mountedModsTab.setAttribute("data-agy-tab-active", modsTabActive ? "true" : "false");
    }
    const mountedAccountsTab = document.getElementById(SETTINGS_TAB_ID);
    if (mountedAccountsTab) {
      mountedAccountsTab.setAttribute("data-agy-tab-active", accountsTabActive ? "true" : "false");
    }

    const handleNativeSettingsTabClick = (clickedBtn) => {
      lastClickedSettingsTab = (clickedBtn.textContent || "").trim().toLowerCase();
      hideAccountsView();
      hideModsView();
      hideMultiMonitorView();
      requestAnimationFrame(() => {
        const latest = findSettingsNavInfo() || info;
        syncAppearancePanel(latest);
        syncModelsPersonaPanel(latest);
        scheduleDomScan();
      });
    };

    if (info.sidebarCol && !info.sidebarCol.dataset.agyBoundSidebarReset) {
      info.sidebarCol.dataset.agyBoundSidebarReset = "1";
      info.sidebarCol.addEventListener(
        "click",
        (ev) => {
          const target = ev.target instanceof Element ? ev.target : null;
          if (!target) return;
          if (
            target.closest(
              `#${SETTINGS_TAB_ID}, #${SETTINGS_MODS_TAB_ID}, #${SETTINGS_MM_TAB_ID}, [data-agy-role="settings-search"]`
            )
          ) {
            return;
          }
          const clickedBtn = target.closest("button, [role='tab'], a, [role='button']");
          if (!clickedBtn || !info.sidebarCol.contains(clickedBtn)) return;
          const ariaLabel = String(clickedBtn.getAttribute("aria-label") || "").trim().toLowerCase();
          if (ariaLabel === "close" || ariaLabel === "close settings" || ariaLabel === "clear search") {
            if (ariaLabel === "clear search") {
              requestAnimationFrame(() => {
                const sbInp = info.sidebarCol?.querySelector?.(
                  "input[data-settings-search='true'], input[data-testid='settings-search-input'], input[placeholder*='Search' i], input[type='search']"
                );
                if (!sbInp || !String(sbInp.value || "").trim()) {
                  modsSearchQuery = "";
                  applyModsSearchFilter("", { fromSidebar: true });
                }
              });
            }
            return;
          }
          handleNativeSettingsTabClick(clickedBtn);
        },
        true
      );
    }

    for (const sib of info.siblingBtns) {
      if (!sib.dataset.agyBoundTabReset) {
        sib.dataset.agyBoundTabReset = "1";
        sib.addEventListener("click", () => {
          handleNativeSettingsTabClick(sib);
        });
      }
    }

    if (!accountsTabActive && !modsTabActive && !mmTabActive && info.contentPane) {
      stampSettingsHost(info.contentPane, "panel");
    }
    syncAppearancePanel(info);
    syncModelsPersonaPanel(info);
  }

  function openAccountsStandaloneOrSettings() {
    const info = findSettingsNavInfo();
    if (info) {
      showAccountsView(info);
    } else {
      openSetupModal(false);
    }
  }

  // ---- First-run / Unconfigured Setup Modal ----
  function openSetupModal(isFirstRun = true) {
    syncThemeClass();
    let backdrop = document.getElementById(SETUP_BACKDROP_ID);
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = SETUP_BACKDROP_ID;
      backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) {
          setupDismissed = true;
          closeSetupModal();
        }
      });
      document.body.appendChild(backdrop);
    }
    let modal = document.getElementById(SETUP_MODAL_ID);
    if (!modal) {
      modal = document.createElement("div");
      modal.id = SETUP_MODAL_ID;
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "false");
      backdrop.appendChild(modal);
    }
    modal.innerHTML = "";
    modal.appendChild(
      buildAccountManagerContent({
        isSetupModal: isFirstRun,
        onDone: () => {
          setupDismissed = true;
          closeSetupModal();
        },
      })
    );
    backdrop.hidden = false;
  }

  function closeSetupModal() {
    const backdrop = document.getElementById(SETUP_BACKDROP_ID);
    if (backdrop) backdrop.hidden = true;
  }

  function isChatComposerTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    if (
      target.closest(`#${MENU_ID}`) ||
      target.closest(`#${ACCOUNTS_VIEW_ID}`) ||
      target.closest(`#${SETUP_BACKDROP_ID}`)
    ) {
      return false;
    }
    if (!target.matches("textarea, [contenteditable='true']")) return false;
    if (target.closest("[class*='setting' i]")) return false;
    const rect = target.getBoundingClientRect();
    return rect.width >= 150 && rect.height >= 18;
  }

  function onComposerInteract(ev) {
    if (setupDismissed) return;
    if (latestConfig?.accountMode !== "unconfigured") return;
    if (!isChatComposerTarget(ev.target)) return;
    openSetupModal(true);
  }

  // ---- Cleanup Legacy Elements & Main DOM Loop ----
  function removeLegacyPanels() {
    for (const oldId of ["agy-dual-usage-panel", "agy-account-trigger-pill", "agy-account-popover", CHAT_NOTE_ID]) {
      const el = document.getElementById(oldId);
      if (el) el.remove();
    }
  }

  function ensureWelcomeSyncButton() {
    return;
    const authedCount = (latestStatus?.profiles || []).filter((p) => p.hasCredentials).length;
    if (authedCount > 0) {
      const existing = document.getElementById("agy-welcome-sync-btn");
      if (existing) existing.remove();
      return;
    }
    if (document.getElementById("agy-welcome-sync-btn")) return;
    const btns = document.querySelectorAll("button, [role='button']");
    for (const b of btns) {
      if (!(b instanceof HTMLElement)) continue;
      if (b.closest(`#${MENU_ID}`) || b.closest(`#${SETUP_BACKDROP_ID}`)) continue;
      const txt = (b.textContent || "").trim().toLowerCase();
      if (txt === "continue with google" || txt === "sign in with google") {
        const syncQuick = document.createElement("button");
        syncQuick.id = "agy-welcome-sync-btn";
        syncQuick.type = "button";
        syncQuick.className = "agy-btn-secondary";
        syncQuick.style.marginTop = "10px";
        syncQuick.style.width = "100%";
        syncQuick.textContent = "Sync accounts from server (agentic-patches)";
        syncQuick.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          openSetupModal(true);
        });
        b.insertAdjacentElement("afterend", syncQuick);
        break;
      }
    }
  }

  function maybeOpenWelcomeSetupModal() {
    return;
    if (setupDismissed || hasAuthedProfiles()) return;
    ensureWelcomeSyncButton();
    // Wait until both config and status have loaded so startup never flashes a setup modal.
    if (!latestConfig || !latestStatus) return;
    if (latestConfig.accountMode !== "unconfigured") return;
    const authedCount = (latestStatus?.profiles || []).filter((p) => p.hasCredentials).length;
    if (authedCount > 0) return;
    const existingBackdrop = document.getElementById(SETUP_BACKDROP_ID);
    if (existingBackdrop && !existingBackdrop.hidden) return;
    const pageText = (document.body?.textContent || "").toLowerCase();
    if (
      pageText.includes("welcome to antigravity") ||
      pageText.includes("continue with google") ||
      pageText.includes("sign in with google")
    ) {
      openSetupModal(true);
    }
  }

  function initRemoteCollabSync() {
    const bridge = window.agyRemoteSyncBridge;
    if (!bridge) {
      return { reposition: () => {}, cleanup: () => {} };
    }

    const COMPOSER_SELECTOR =
      "textarea, [contenteditable='true'][role='textbox'], .ProseMirror, [data-lexical-editor='true']";
    const UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
    const ATTR_KEYS = ["data-conversation-id", "data-cascade-id", "data-thread-id"];

    let selfClientId = null;
    let getStateInFlight = null;
    let lastGetStateAttemptAt = 0;
    let pendingDraftsBeforeIdentity = [];
    let applyingRemoteDraft = false;
    let applyingRemoteDraftUntil = 0;
    const lastLocalInputAt = new WeakMap();
    const lastAppliedRemoteText = new WeakMap();
    const validatedComposers = new WeakSet();
    const lastSentDraftByConv = new Map();
    const pendingSendTimers = new Map();
    const lastSubmitAtByConv = new Map();
    const SUBMIT_COOLDOWN_MS = 1200;
    const deferredApplyTimers = new WeakMap();
    const pillByKey = new Map(); // `${conversationId}:${clientId}` -> { el, composer, fadeTimer, removeTimer }
    let repositionRafId = 0;

    function isCollabComposer(el) {
      if (!(el instanceof HTMLElement)) return false;
      if (validatedComposers.has(el)) return true;
      if (
        el.closest(`#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${SETUP_BACKDROP_ID}, [class*='setting' i], [aria-label*='setting' i], .monaco-editor`)
      ) {
        return false;
      }
      if (el.classList.contains("inputarea")) return false;
      if (!el.matches(COMPOSER_SELECTOR)) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 120 && rect.height >= 16) {
        validatedComposers.add(el);
        return true;
      }
      return false;
    }

    function listCollabComposers() {
      const out = [];
      for (const el of document.querySelectorAll(COMPOSER_SELECTOR)) {
        if (isCollabComposer(el)) out.push(el);
      }
      return out;
    }

    function extractUrlConversationIds() {
      const src = `${window.location.pathname || ""} ${window.location.hash || ""} ${window.location.search || ""}`;
      const matches = src.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi);
      if (!matches || matches.length === 0) return [];
      const seen = new Set();
      const out = [];
      for (const raw of matches) {
        const id = raw.toLowerCase();
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      return out;
    }

    function resolveConversationId(el) {
      let node = el;
      while (node && node !== document.body && node !== document.documentElement) {
        for (const attr of ATTR_KEYS) {
          const val = node.getAttribute?.(attr);
          if (val && val.trim()) return val.trim().toLowerCase();
        }
        for (const probe of [node.id, node.getAttribute?.("data-testid")]) {
          if (!probe) continue;
          const m = UUID_RE.exec(probe);
          if (m) return m[1].toLowerCase();
        }
        node = node.parentElement;
      }
      const urlIds = extractUrlConversationIds();
      if (urlIds.length === 1) {
        return urlIds[0];
      }
      if (urlIds.length > 1) {
        const composers = listCollabComposers().sort((a, b) => {
          const ra = a.getBoundingClientRect();
          const rb = b.getBoundingClientRect();
          if (Math.abs(ra.left - rb.left) > 24) return ra.left - rb.left;
          return ra.top - rb.top;
        });
        const idx = composers.indexOf(el);
        if (idx >= 0 && idx < urlIds.length) {
          return urlIds[idx];
        }
      }
      return "active";
    }

    function findComposersForConversation(conversationId) {
      const all = listCollabComposers();
      if (all.length === 0) return [];
      const exact = all.filter((el) => resolveConversationId(el) === conversationId);
      if (exact.length > 0) return exact;
      if (conversationId === "active") {
        const focused = all.find((el) => el === document.activeElement || el.contains(document.activeElement));
        return [focused || all[0]];
      }
      return [];
    }

    function getComposerText(el) {
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
        return el.value || "";
      }
      return (el.textContent || "").replace(/\r\n/g, "\n");
    }

    function getComposerSelection(el) {
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
        return {
          selectionStart: el.selectionStart ?? 0,
          selectionEnd: el.selectionEnd ?? 0,
        };
      }
      return { selectionStart: 0, selectionEnd: 0 };
    }

    function applyComposerText(el, text) {
      if (getComposerText(el) === text) {
        lastAppliedRemoteText.set(el, text);
        return;
      }
      applyingRemoteDraft = true;
      applyingRemoteDraftUntil = Date.now() + 250;
      lastAppliedRemoteText.set(el, text);
      try {
        if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, "value");
          if (desc && typeof desc.set === "function") {
            desc.set.call(el, text);
          } else {
            el.value = text;
          }
          try {
            el.dispatchEvent(
              new InputEvent("input", {
                bubbles: true,
                cancelable: true,
                data: text,
                inputType: "insertReplacementText",
              })
            );
          } catch {
            el.dispatchEvent(new Event("input", { bubbles: true }));
          }
        } else {
          // agy-apply-composer-text:start
          // Lexical/ProseMirror contenteditable editors sync selection asynchronously;
          // only touch focus/execCommand when the user is already focused inside this composer.
          const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const wasFocusedInside = Boolean(prevActive && (prevActive === el || el.contains(prevActive)));
          let updatedViaExec = false;
          if (wasFocusedInside) {
            const sel = window.getSelection?.();
            try {
              document.execCommand("selectAll", false);
              document.execCommand("delete", false);
              if (getComposerText(el) !== "" && sel) {
                const range = document.createRange();
                range.selectNodeContents(el);
                sel.removeAllRanges();
                sel.addRange(range);
                document.execCommand("delete", false);
              }
              if (text !== "") {
                document.execCommand("insertText", false, text);
              }
              updatedViaExec = getComposerText(el) === text;
            } catch {}
          }
          const isManagedRichEditor =
            el.getAttribute?.("data-lexical-editor") === "true" ||
            Boolean(el.classList?.contains?.("ProseMirror"));
          if (!updatedViaExec && !isManagedRichEditor) {
            el.textContent = text;
            try {
              el.dispatchEvent(
                new InputEvent("input", {
                  bubbles: true,
                  cancelable: true,
                  data: text,
                  inputType: "insertReplacementText",
                })
              );
            } catch {
              el.dispatchEvent(new Event("input", { bubbles: true }));
            }
          }
          // agy-apply-composer-text:end
        }
      } finally {
        applyingRemoteDraft = false;
      }
    }

    function positionPill(pill, composer) {
      if (!pill || !composer || !document.contains(composer)) {
        if (pill) pill.style.display = "none";
        return;
      }
      const rect = composer.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 10) {
        pill.style.display = "none";
        return;
      }
      pill.style.display = "inline-flex";
      const pRect = pill.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const left = Math.max(8, Math.min(rect.left, vw - Math.max(pRect.width, 140) - 8));
      const top = Math.max(8, rect.top - (pRect.height || 24) - 6);
      pill.style.left = `${Math.round(left)}px`;
      pill.style.top = `${Math.round(top)}px`;
    }

    function repositionAllPills() {
      if (pillByKey.size === 0) return;
      for (const [key, entry] of pillByKey.entries()) {
        if (!document.contains(entry.el)) {
          pillByKey.delete(key);
          continue;
        }
        positionPill(entry.el, entry.composer);
      }
    }

    function scheduleRepositionPills() {
      if (pillByKey.size === 0 || repositionRafId) return;
      repositionRafId = requestAnimationFrame(() => {
        repositionRafId = 0;
        repositionAllPills();
      });
    }

    function removePill(key) {
      const entry = pillByKey.get(key);
      if (!entry) return;
      if (entry.fadeTimer) clearTimeout(entry.fadeTimer);
      if (entry.removeTimer) clearTimeout(entry.removeTimer);
      entry.el.remove();
      pillByKey.delete(key);
    }

    function showTypingPill(composer, conversationId, clientId, clientLabel, previewText) {
      const key = `${conversationId}:${clientId}`;
      let entry = pillByKey.get(key);
      if (!entry || !document.contains(entry.el)) {
        const el = document.createElement("div");
        el.className = "agy-collab-typing-pill";
        const dot = document.createElement("span");
        dot.className = "agy-collab-typing-dot";
        const label = document.createElement("span");
        label.className = "agy-collab-typing-label";
        const preview = document.createElement("span");
        preview.className = "agy-collab-typing-preview";
        el.appendChild(dot);
        el.appendChild(label);
        el.appendChild(preview);
        document.body.appendChild(el);
        entry = { el, composer, fadeTimer: null, removeTimer: null, labelEl: label, previewEl: preview };
        pillByKey.set(key, entry);
      }
      entry.composer = composer;
      entry.el.removeAttribute("data-fading");
      entry.labelEl.textContent = `${clientLabel} is typing...`;
      if (previewText) {
        entry.previewEl.textContent = previewText;
        entry.previewEl.style.display = "";
      } else {
        entry.previewEl.textContent = "";
        entry.previewEl.style.display = "none";
      }
      positionPill(entry.el, composer);

      if (entry.fadeTimer) clearTimeout(entry.fadeTimer);
      if (entry.removeTimer) clearTimeout(entry.removeTimer);
      entry.fadeTimer = setTimeout(() => {
        entry.el.setAttribute("data-fading", "true");
        entry.removeTimer = setTimeout(() => removePill(key), 260);
      }, 4000);
    }

    function shouldBlockRemoteClear(composer, incomingText) {
      if (incomingText !== "") return false;
      const localText = getComposerText(composer);
      if (localText.length === 0) return false;
      return lastAppliedRemoteText.get(composer) !== localText;
    }

    function scheduleDeferredMirror(composer, text) {
      const prevTimer = deferredApplyTimers.get(composer);
      if (prevTimer) clearTimeout(prevTimer);
      const timer = setTimeout(() => {
        deferredApplyTimers.delete(composer);
        if (!document.contains(composer)) return;
        if (shouldBlockRemoteClear(composer, text)) return;
        const lastTyped = lastLocalInputAt.get(composer) || 0;
        if (Date.now() - lastTyped >= 250) {
          applyComposerText(composer, text);
        }
      }, 300);
      deferredApplyTimers.set(composer, timer);
    }

    function setSelfClientId(clientId) {
      if (!clientId || typeof clientId !== "string") return;
      selfClientId = clientId;
      for (const key of [...pillByKey.keys()]) {
        if (key.endsWith(`:${selfClientId}`)) {
          removePill(key);
        }
      }
    }

    function flushPendingDrafts() {
      if (pendingDraftsBeforeIdentity.length === 0) return;
      const queued = pendingDraftsBeforeIdentity;
      pendingDraftsBeforeIdentity = [];
      for (const ev of queued) {
        handleIncomingDraft(ev);
      }
    }

    function ensureSelfClientId() {
      if (selfClientId || typeof bridge.getState !== "function") return;
      if (getStateInFlight) return;
      const now = Date.now();
      if (lastGetStateAttemptAt > 0 && now - lastGetStateAttemptAt < 3000) return;
      lastGetStateAttemptAt = now;
      getStateInFlight = Promise.resolve(bridge.getState())
        .then((state) => {
          if (!state || typeof state !== "object") return;
          if (state.clientId) setSelfClientId(state.clientId);
          const drafts = Array.isArray(state.drafts)
            ? state.drafts
            : state.drafts && typeof state.drafts === "object"
              ? Object.values(state.drafts)
              : [];
          for (const d of drafts) {
            if (d && typeof d === "object") {
              handleIncomingDraft({ type: "draft", ...d });
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          getStateInFlight = null;
          flushPendingDrafts();
        });
    }

    function handleIncomingDraft(event) {
      if (!event || typeof event !== "object") return;
      if (!selfClientId) {
        // Hold incoming drafts while initial getState() is resolving so self-echoed
        // events do not render a "<hostname> is typing..." pill before identity arrives.
        if (getStateInFlight) {
          if (pendingDraftsBeforeIdentity.length < 32) {
            pendingDraftsBeforeIdentity.push(event);
          }
          return;
        }
        ensureSelfClientId();
        if (getStateInFlight) {
          if (pendingDraftsBeforeIdentity.length < 32) {
            pendingDraftsBeforeIdentity.push(event);
          }
          return;
        }
      }
      if (selfClientId && event.clientId && event.clientId === selfClientId) return;
      const conversationId = String(event.conversationId || "active");
      const clientId = String(event.clientId || "remote");
      const clientLabel = String(event.clientLabel || event.clientName || "Remote peer");
      const text = typeof event.text === "string" ? event.text : "";
      const typing = Boolean(event.typing);

      const targets = findComposersForConversation(conversationId);
      for (const composer of targets) {
        const lastTyped = lastLocalInputAt.get(composer) || 0;
        const isLocallyIdle = Date.now() - lastTyped >= 1000;
        if (typing) {
          const preview = !isLocallyIdle && text ? `"${text.slice(-40)}"` : "";
          showTypingPill(composer, conversationId, clientId, clientLabel, preview);
        } else {
          removePill(`${conversationId}:${clientId}`);
        }

        if (shouldBlockRemoteClear(composer, text)) {
          continue;
        }
        if (text.length > 0 && Date.now() - (lastSubmitAtByConv.get(conversationId) || 0) < SUBMIT_COOLDOWN_MS) {
          continue;
        }
        if (isLocallyIdle) {
          applyComposerText(composer, text);
        } else {
          scheduleDeferredMirror(composer, text);
        }
      }
    }

    function handleRemoteEvent(event) {
      if (!event || typeof event !== "object") return;
      if (event.type === "draft") {
        handleIncomingDraft(event);
      } else if (event.type === "storage") {
        window.dispatchEvent(new CustomEvent("agy-remote-storage-sync", { detail: event }));
      }
    }

    function emitDraftDebounced(composer) {
      if (applyingRemoteDraft || Date.now() < applyingRemoteDraftUntil || typeof bridge.updateDraft !== "function") {
        return;
      }
      const curText = getComposerText(composer);
      if (lastAppliedRemoteText.get(composer) === curText) {
        return;
      }
      const conversationId = resolveConversationId(composer);
      if (Date.now() - (lastSubmitAtByConv.get(conversationId) || 0) < SUBMIT_COOLDOWN_MS) {
        return;
      }
      lastLocalInputAt.set(composer, Date.now());

      const prev = pendingSendTimers.get(conversationId);
      if (prev) clearTimeout(prev);

      const timer = setTimeout(() => {
        pendingSendTimers.delete(conversationId);
        if (!document.contains(composer)) return;
        const text = getComposerText(composer);
        if (lastSentDraftByConv.get(conversationId) === text) return;
        lastSentDraftByConv.set(conversationId, text);
        const sel = getComposerSelection(composer);
        void Promise.resolve(
          bridge.updateDraft({
            conversationId,
            text,
            selectionStart: sel.selectionStart,
            selectionEnd: sel.selectionEnd,
            typing: text.length > 0,
          })
        )
          .then((res) => {
            if (!selfClientId && res?.draft?.clientId) {
              setSelfClientId(res.draft.clientId);
            }
          })
          .catch(() => {});
      }, 15);
      pendingSendTimers.set(conversationId, timer);
    }

    function clearDraftOnSubmit(composer) {
      if (typeof bridge.updateDraft !== "function") return;
      const conversationId = resolveConversationId(composer);
      lastSubmitAtByConv.set(conversationId, Date.now());
      lastSentDraftByConv.set(conversationId, "");
      lastAppliedRemoteText.delete(composer);
      const prev = pendingSendTimers.get(conversationId);
      if (prev) {
        clearTimeout(prev);
        pendingSendTimers.delete(conversationId);
      }
      void Promise.resolve(
        bridge.updateDraft({
          conversationId,
          text: "",
          selectionStart: 0,
          selectionEnd: 0,
          typing: false,
        })
      )
        .then((res) => {
          if (!selfClientId && res?.draft?.clientId) {
            setSelfClientId(res.draft.clientId);
          }
        })
        .catch(() => {});
    }

    function onDocInputOrKeyup(ev) {
      if (applyingRemoteDraft) return;
      const composer = ev.target instanceof Element ? ev.target.closest(COMPOSER_SELECTOR) : null;
      if (!composer || !isCollabComposer(composer)) return;
      emitDraftDebounced(composer);
    }

    function onDocKeyDown(ev) {
      if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) {
        return;
      }
      const composer = ev.target instanceof Element ? ev.target.closest(COMPOSER_SELECTOR) : null;
      if (!composer || !isCollabComposer(composer)) return;
      clearDraftOnSubmit(composer);
    }

    function onDocClick(ev) {
      const btn =
        ev.target instanceof Element
          ? ev.target.closest("button[type='submit'], button[aria-label*='send' i], button[aria-label*='queue' i], button[aria-label*='submit' i], [data-testid*='send' i]")
          : null;
      if (!btn) return;
      if (btn.closest(`#${MENU_ID}`) || btn.closest(`#${ACCOUNTS_VIEW_ID}`) || btn.closest(`#${SETUP_BACKDROP_ID}`)) {
        return;
      }
      const pane = btn.closest("form, [data-conversation-id], [data-cascade-id], [data-thread-id]") || btn.parentElement?.parentElement;
      if (!pane) return;
      const composer = pane.querySelector(COMPOSER_SELECTOR);
      if (composer && isCollabComposer(composer)) {
        clearDraftOnSubmit(composer);
      }
    }

    document.addEventListener("input", onDocInputOrKeyup, true);
    document.addEventListener("keydown", onDocKeyDown, true);
    document.addEventListener("click", onDocClick, true);
    window.addEventListener("resize", scheduleRepositionPills, { capture: true, passive: true });
    window.addEventListener("scroll", scheduleRepositionPills, { capture: true, passive: true });

    let unsubSync = null;
    if (typeof bridge.onEvent === "function") {
      unsubSync = bridge.onEvent((event) => {
        handleRemoteEvent(event);
      });
    }

    ensureSelfClientId();

    return {
      reposition: repositionAllPills,
      cleanup: () => {
        if (repositionRafId) {
          cancelAnimationFrame(repositionRafId);
          repositionRafId = 0;
        }
        document.removeEventListener("input", onDocInputOrKeyup, true);
        document.removeEventListener("keydown", onDocKeyDown, true);
        document.removeEventListener("click", onDocClick, true);
        window.removeEventListener("resize", scheduleRepositionPills, true);
        window.removeEventListener("scroll", scheduleRepositionPills, true);
        if (unsubSync) {
          try {
            unsubSync();
          } catch {}
        }
        for (const timer of pendingSendTimers.values()) {
          clearTimeout(timer);
        }
        pendingSendTimers.clear();
        for (const key of [...pillByKey.keys()]) {
          removePill(key);
        }
      },
    };
  }

  const collabSync = initRemoteCollabSync();

  // ---- Local Per-Thread Draft Persistence (agy.threadDrafts.v1) ----
  function initLocalDraftPersistence() {
    const STORAGE_KEY = "agy.threadDrafts.v1";
    const MAX_THREADS = 50;
    const MAX_TEXT_BYTES = 32768;
    const COMPOSER_SELECTOR =
      "textarea, [contenteditable='true'][role='textbox'], .ProseMirror, [data-lexical-editor='true']";
    const ATTR_KEYS = ["data-cascade-id", "data-conversation-id", "data-thread-id"];
    const saveTimers = new Map();
    const lastSubmitAtByThread = new Map();
    const SUBMIT_COOLDOWN_MS = 1200;
    const restoredComposers = new WeakSet();
    let restoringDraft = false;
    let hasSavedDrafts = false;
    try {
      const initialRaw = window.localStorage?.getItem(STORAGE_KEY);
      hasSavedDrafts = Boolean(initialRaw && initialRaw !== "{}");
    } catch {}

    function readStore() {
      try {
        const raw = window.localStorage?.getItem(STORAGE_KEY);
        if (!raw) {
          hasSavedDrafts = false;
          return {};
        }
        const parsed = JSON.parse(raw);
        const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        hasSavedDrafts = Object.keys(obj).length > 0;
        return obj;
      } catch {
        return {};
      }
    }

    function writeStore(map) {
      try {
        const entries = Object.entries(map)
          .filter(([, v]) => v && typeof v.text === "string" && v.text.length > 0)
          .sort((a, b) => (Number(b[1].updatedAt) || 0) - (Number(a[1].updatedAt) || 0))
          .slice(0, MAX_THREADS);
        const trimmed = {};
        for (const [k, v] of entries) trimmed[k] = v;
        hasSavedDrafts = entries.length > 0;
        window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(trimmed));
      } catch {
        // Ignore storage quota or sandbox errors.
      }
    }

    function saveDraft(threadId, text) {
      const id = String(threadId || "").trim();
      if (!id) return false;
      const cleanText = typeof text === "string" ? text.slice(0, MAX_TEXT_BYTES) : "";
      const store = readStore();
      if (!cleanText) {
        delete store[id];
      } else {
        store[id] = { text: cleanText, updatedAt: Date.now() };
      }
      writeStore(store);
      return true;
    }

    function loadDraft(threadId) {
      const id = String(threadId || "").trim();
      if (!id) return "";
      const entry = readStore()[id];
      return entry && typeof entry.text === "string" ? entry.text : "";
    }

    function clearDraft(threadId) {
      const id = String(threadId || "").trim();
      if (!id) return;
      const prev = saveTimers.get(id);
      if (prev) {
        clearTimeout(prev);
        saveTimers.delete(id);
      }
      const store = readStore();
      if (Object.prototype.hasOwnProperty.call(store, id)) {
        delete store[id];
        writeStore(store);
      }
    }

    function getText(composer) {
      if (!composer) return "";
      if (composer instanceof HTMLTextAreaElement || composer.tagName === "TEXTAREA") {
        return composer.value || "";
      }
      return composer.textContent || "";
    }

    function setText(composer, text) {
      if (!composer) return false;
      if (composer instanceof HTMLTextAreaElement || composer.tagName === "TEXTAREA") {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        if (setter) setter.call(composer, text);
        else composer.value = text;
        composer.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      const isManagedRichEditor =
        composer.getAttribute?.("data-lexical-editor") === "true" ||
        Boolean(composer.classList?.contains?.("ProseMirror"));
      if (isManagedRichEditor) {
        const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const wasFocusedInside = Boolean(prevActive && (prevActive === composer || composer.contains(prevActive)));
        if (wasFocusedInside && typeof document.execCommand === "function") {
          try {
            document.execCommand("selectAll", false);
            document.execCommand("delete", false);
            if (text !== "") document.execCommand("insertText", false, text);
            return getText(composer) === text;
          } catch {}
        }
        return false;
      }
      composer.textContent = text;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }

    function resolveThreadId(composer) {
      let cur = composer;
      for (let d = 0; cur && d < 12; d += 1) {
        for (const attr of ATTR_KEYS) {
          const val = cur.getAttribute?.(attr);
          if (val && val.trim()) return val.trim();
        }
        cur = cur.parentElement;
      }
      try {
        const sp = new URLSearchParams(String(window.location?.search || ""));
        const focused = sp.get("focused");
        if (focused && focused.trim()) return focused.trim();
      } catch {}
      const m = /\/c\/([^/?#+]+)/.exec(String(window.location?.pathname || ""));
      if (m && m[1]) {
        try {
          return decodeURIComponent(m[1]).trim();
        } catch {
          return m[1].trim();
        }
      }
      return "home";
    }

    function isEligibleComposer(composer) {
      if (!composer || !(composer instanceof Element)) return false;
      if (
        composer.closest(
          `#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}, #${MM_VIEW_ID}, #${APPEARANCE_PANEL_ID}, #${SETUP_BACKDROP_ID}, #${ADD_ACCOUNT_BACKDROP_ID}, #agy-browser-tabstrip, #agy-sidebar-context-menu`
        )
      ) {
        return false;
      }
      return true;
    }

    function restoreIfEmpty(composer) {
      if (!composer || !isEligibleComposer(composer)) return false;
      const curText = getText(composer);
      if (curText.length > 0) return false;
      const threadId = resolveThreadId(composer);
      const saved = loadDraft(threadId);
      if (!saved) return false;
      restoringDraft = true;
      try {
        setText(composer, saved);
        restoredComposers.add(composer);
      } finally {
        restoringDraft = false;
      }
      return true;
    }

    function restoreAllVisible() {
      let list = [];
      try {
        list = document.querySelectorAll(COMPOSER_SELECTOR);
      } catch {
        return;
      }
      for (const el of list) {
        if (!restoredComposers.has(el)) {
          restoreIfEmpty(el);
        }
      }
    }

    function onInput(ev) {
      if (restoringDraft) return;
      if (ev.type === "keyup" && ev.key === "Enter") return;
      const composer = ev.target instanceof Element ? ev.target.closest(COMPOSER_SELECTOR) : null;
      if (!composer || !isEligibleComposer(composer)) return;
      const threadId = resolveThreadId(composer);
      if (Date.now() - (lastSubmitAtByThread.get(threadId) || 0) < SUBMIT_COOLDOWN_MS) {
        return;
      }
      const text = getText(composer);
      const prev = saveTimers.get(threadId);
      if (prev) clearTimeout(prev);
      if (text.length === 0) {
        // Clear saved draft only on explicit user input (never synthetic/background clears).
        if (ev.isTrusted !== false) {
          clearDraft(threadId);
        }
        return;
      }
      const timer = setTimeout(() => {
        saveTimers.delete(threadId);
        saveDraft(threadId, getText(composer));
      }, 150);
      saveTimers.set(threadId, timer);
    }

    function onKeyDown(ev) {
      if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.metaKey || ev.ctrlKey || ev.altKey) {
        return;
      }
      const composer = ev.target instanceof Element ? ev.target.closest(COMPOSER_SELECTOR) : null;
      if (!composer || !isEligibleComposer(composer)) return;
      const threadId = resolveThreadId(composer);
      lastSubmitAtByThread.set(threadId, Date.now());
      clearDraft(threadId);
    }

    function onClick(ev) {
      const btn =
        ev.target instanceof Element
          ? ev.target.closest("button[type='submit'], button[aria-label*='send' i], button[aria-label*='queue' i], [data-testid*='send' i], [data-testid*='submit' i]")
          : null;
      if (!btn || btn.closest(`#${MENU_ID}, #${ACCOUNTS_VIEW_ID}, #${SETUP_BACKDROP_ID}`)) return;
      const pane = btn.closest("form, [data-conversation-id], [data-cascade-id], [data-thread-id]") || btn.parentElement?.parentElement;
      const composer = pane?.querySelector?.(COMPOSER_SELECTOR);
      if (composer && isEligibleComposer(composer)) {
        const threadId = resolveThreadId(composer);
        lastSubmitAtByThread.set(threadId, Date.now());
        clearDraft(threadId);
      }
    }

    let popStateTimer = null;
    const onPopState = () => {
      if (popStateTimer) clearTimeout(popStateTimer);
      popStateTimer = setTimeout(() => {
        popStateTimer = null;
        if (hasSavedDrafts) restoreAllVisible();
      }, 60);
    };

    document.addEventListener("input", onInput, true);
    document.addEventListener("keyup", onInput, true);
    document.addEventListener("paste", onInput, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    let initRestoreTimer = setTimeout(() => {
      initRestoreTimer = null;
      if (hasSavedDrafts) restoreAllVisible();
    }, 120);

    let unsubDraftChildList = null;
    let moTimer = null;
    if (document.body && typeof agyDomBus?.subscribeChildList === "function") {
      // Ignore #agy-browser-tabstrip, #agy-account-menu, #agy-fx-bg-host (enforced by domBus) plus prose/markdown.
      unsubDraftChildList = agyDomBus.subscribeChildList(
        (addedNodes) => {
          if (!hasSavedDrafts || !addedNodes || addedNodes.length === 0) return;
          if (moTimer) clearTimeout(moTimer);
          moTimer = setTimeout(() => {
            moTimer = null;
            if (hasSavedDrafts) restoreAllVisible();
          }, 250);
        },
        { ignoreSelector: ".prose, .markdown" }
      );
    }

    const api = {
      STORAGE_KEY,
      saveDraft,
      loadDraft,
      clearDraft,
      restoreIfEmpty,
      restoreAllVisible,
      cleanup: () => {
        document.removeEventListener("input", onInput, true);
        document.removeEventListener("keyup", onInput, true);
        document.removeEventListener("paste", onInput, true);
        document.removeEventListener("keydown", onKeyDown, true);
        document.removeEventListener("click", onClick, true);
        window.removeEventListener("popstate", onPopState);
        if (popStateTimer) {
          clearTimeout(popStateTimer);
          popStateTimer = null;
        }
        if (initRestoreTimer) {
          clearTimeout(initRestoreTimer);
          initRestoreTimer = null;
        }
        if (moTimer) {
          clearTimeout(moTimer);
          moTimer = null;
        }
        if (unsubDraftChildList) {
          unsubDraftChildList();
          unsubDraftChildList = null;
        }
        for (const t of saveTimers.values()) clearTimeout(t);
        saveTimers.clear();
      },
    };
    window.__agyDraftPersistence = api;
    return api;
  }

  const localDraftPersistence = initLocalDraftPersistence();

  // ---- Onboarding, Terms ("One more thing"), NUX & Menu-Kickback Suppression ----
  const dismissedPopupEls = new WeakSet();
  let lastSyncedStorageEmail = null;
  let lastStorageSyncAt = 0;

  function hasAuthedProfiles() {
    if (statusHasAuthedProfiles(latestStatus)) return true;
    if (!window.__agyAllowManualSignIn) {
      if (lastKnownAuthedAt > 0 && Date.now() - lastKnownAuthedAt < AUTH_STATE_GRACE_MS) {
        return true;
      }
      if (!latestStatus && readCachedAuthStateFresh()) {
        return true;
      }
    }
    return false;
  }

  function ensureOnboardingStorageAccepted(emailOverride = null) {
    if (!isModEnabled("onboardingBypass")) return;
    const ns = window.nativeStorage;
    if (!ns || typeof ns.getItems !== "function" || typeof ns.updateItems !== "function") {
      return;
    }
    const targetEmail =
      (typeof emailOverride === "string" && emailOverride.trim()) ||
      (typeof latestStatus?.activeEmail === "string" && latestStatus.activeEmail.trim()) ||
      null;
    const now = Date.now();
    if (targetEmail === lastSyncedStorageEmail && now - lastStorageSyncAt < 3000) {
      return;
    }
    lastStorageSyncAt = now;
    void Promise.resolve(ns.getItems())
      .then((items) => {
        const cur = items && typeof items === "object" ? items : {};
        const patch = {};
        const desired = {
          "agy.onboarding.welcomeModalSeen": "true",
          "jetski.onboarding.cloudResourceDisclosureSeen": "true",
          "agy.workflows.deprecation_banner_dismissed": "true",
          "ide-install-wizard-shown": "true",
        };
        if (cur["agy.onboarding.lastLoginIsGcpTos"] !== "true" && cur["agy.onboarding.lastLoginIsGcpTos"] !== "false") {
          desired["agy.onboarding.lastLoginIsGcpTos"] = "false";
        }
        if (targetEmail) {
          desired["agy.onboarding.lastLoginUsername"] = targetEmail;
        }
        for (const [k, v] of Object.entries(desired)) {
          if (cur[k] !== v) {
            patch[k] = v;
          }
        }
        if (Object.keys(patch).length > 0) {
          lastSyncedStorageEmail = targetEmail;
          return ns.updateItems(patch);
        }
        lastSyncedStorageEmail = targetEmail;
        return undefined;
      })
      .catch(() => {});
  }

  function clickPopupButtonOnce(btn) {
    if (!(btn instanceof HTMLElement)) return false;
    if (dismissedPopupEls.has(btn)) return false;
    dismissedPopupEls.add(btn);
    try {
      btn.click();
      return true;
    } catch {
      return false;
    }
  }

  function isOwnPatchElement(el) {
    if (!(el instanceof HTMLElement)) return false;
    return Boolean(
      el.closest(`#${MENU_ID}`) ||
        el.closest(`#${SIDEBAR_PROFILE_BAR_ID}`) ||
        el.closest(`#${ACCOUNTS_VIEW_ID}`) ||
        el.closest(`#${SETUP_BACKDROP_ID}`) ||
        el.closest(`#${SETUP_MODAL_ID}`)
    );
  }

  function suppressIntrusivePopups() {
    if (!isModEnabled("onboardingBypass")) return;
    // 1. Post-onboarding Terms modal ("One more thing to know before you start").
    const termsContinue = document.querySelector('[data-testid="post-onboarding-terms-continue"]');
    const termsBody = document.querySelector('[data-testid="post-onboarding-terms-body"]');
    if (termsContinue || termsBody) {
      lastStorageSyncAt = 0;
      ensureOnboardingStorageAccepted();
      if (termsContinue instanceof HTMLElement) {
        clickPopupButtonOnce(termsContinue);
      }
    }

    // 2. Post-onboarding Welcome modal.
    const welcomeModal = document.querySelector('[data-testid="post-onboarding-welcome-modal"]');
    if (welcomeModal instanceof HTMLElement) {
      lastStorageSyncAt = 0;
      ensureOnboardingStorageAccepted();
      const dismissBtn =
        welcomeModal.querySelector('button[data-autofocus="true"]') ||
        welcomeModal.querySelector("button:last-of-type");
      if (dismissBtn instanceof HTMLElement) {
        clickPopupButtonOnce(dismissBtn);
      }
    }

    // 3. Always-mounted Cascade NUX promo modals (never touch inline non-modal cards).
    const modalNuxCards = document.querySelectorAll(
      '[data-modal-shell] [data-testid="nux-card"], [role="dialog"] [data-testid="nux-card"]'
    );
    for (const card of modalNuxCards) {
      if (!(card instanceof HTMLElement) || isOwnPatchElement(card)) continue;
      const closeBtn = card.querySelector('button[type="button"][aria-label], button[aria-label*="close" i]');
      if (closeBtn instanceof HTMLElement) {
        clickPopupButtonOnce(closeBtn);
      }
    }

    // 4. Text fallback if Antigravity renames the post-onboarding terms data-testid.
    const CONFLICT_COMPOSER_SEL =
      'textarea, input, [contenteditable="true"], .surface-composer-card, [data-agy-role="composer"], [data-testid="model-selector-trigger"], form';
    const climbConflictPill = (startEl, baseLen) => {
      let cur = startEl;
      for (let depth = 0; depth < 6; depth += 1) {
        const parent = cur.parentElement;
        if (!(parent instanceof HTMLElement)) break;
        const tag = parent.tagName;
        if (tag === "BODY" || tag === "HTML" || tag === "MAIN") break;
        if (isOwnPatchElement(parent)) break;
        if (parent.children.length > 4) break;
        if (parent.querySelector?.(CONFLICT_COMPOSER_SEL)) break;
        if ((parent.textContent || "").trim().length > baseLen + 24) break;
        cur = parent;
      }
      return cur;
    };
    const CONFLICT_PHRASE = "this conversation is also open in another app";
    // Restore any previously over-hidden ancestor wrapping the chat composer, or any
    // element React reused for a non-conflict message (such as a real error banner),
    // and upgrade already-hidden inner text spans to hide their outer [warning X] pill too.
    for (const hiddenEl of document.querySelectorAll('[data-agy-hidden-conflict="1"]')) {
      if (!(hiddenEl instanceof HTMLElement)) continue;
      const rawText = (hiddenEl.textContent || "").trim();
      if (hiddenEl.querySelector?.(CONFLICT_COMPOSER_SEL) || !rawText.toLowerCase().includes(CONFLICT_PHRASE)) {
        hiddenEl.style.removeProperty("display");
        hiddenEl.removeAttribute("data-agy-hidden-conflict");
        continue;
      }
      const pill = climbConflictPill(hiddenEl, rawText.length);
      if (pill !== hiddenEl && pill.getAttribute("data-agy-hidden-conflict") !== "1") {
        pill.style.setProperty("display", "none", "important");
        pill.setAttribute("data-agy-hidden-conflict", "1");
      }
    }
    const conflictBanners = document.querySelectorAll(
      '[role="alert"], [role="status"], [data-testid*="conflict" i], [data-testid*="banner" i], [data-testid*="warning" i]'
    );
    for (const el of conflictBanners) {
      if (!(el instanceof HTMLElement) || el.getAttribute("data-agy-hidden-conflict") === "1") continue;
      if (isOwnPatchElement(el)) continue;
      if (el.closest?.('[role="dialog"], .surface-composer-card, .prose, .markdown')) continue;
      if (el.querySelector?.(CONFLICT_COMPOSER_SEL)) continue;
      const raw = (el.textContent || "").trim();
      if (raw.length < 40 || raw.length > 220) continue;
      if (!raw.toLowerCase().includes(CONFLICT_PHRASE)) continue;
      // Only match the innermost element containing the phrase so ancestors wrapping the composer stay visible.
      let childHasPhrase = false;
      for (const ch of el.children) {
        if ((ch.textContent || "").toLowerCase().includes(CONFLICT_PHRASE)) {
          childHasPhrase = true;
          break;
        }
      }
      if (childHasPhrase) continue;
      const target = climbConflictPill(el, raw.length);
      target.style.setProperty("display", "none", "important");
      target.setAttribute("data-agy-hidden-conflict", "1");
    }
    const dialogs = document.querySelectorAll('[data-modal-shell], [role="dialog"]');
    for (const dlg of dialogs) {
      if (!(dlg instanceof HTMLElement) || isOwnPatchElement(dlg) || dismissedPopupEls.has(dlg)) continue;
      const text = (dlg.textContent || "").toLowerCase();
      if (
        (text.includes("one more thing") && text.includes("before you start")) ||
        (text.includes("terms of use") && text.includes("telemetry") && dlg.querySelector('a[href*="antigravity.google/terms"]'))
      ) {
        dismissedPopupEls.add(dlg);
        lastStorageSyncAt = 0;
        ensureOnboardingStorageAccepted();
        const btns = dlg.querySelectorAll("button");
        for (const b of btns) {
          if (!(b instanceof HTMLElement)) continue;
          const label = (b.textContent || "").trim().toLowerCase();
          if (label === "continue" || label === "accept" || label === "i agree" || label === "got it" || label === "get started") {
            clickPopupButtonOnce(b);
            break;
          }
        }
      }
    }

    // 5. Suppress transient native "Signing in on <host>" / sign-in interstitial overlays when authed,
    // and ensure legitimate sign-in overlays never block the workspace, tab bar, or composer behind them.
    const AUTH_OVERLAY_RE =
      /\bsigning\s+in(?:\s+on\s+\S+)?|\bsign\s+in\s+on\s+\S+|\bfinish\s+(?:this\s+)?sign[- ]?in\s+on\s+\S+|\bsign\s+in\s+to\s+antigravity\b|\bcontinue\s+with\s+google\b|\bsign\s+in\s+with\s+google\b|\bwelcome\s+to\s+antigravity\b|\buse\s+enterprise\s+sso\b/i;
    const PROTECTED_UI_SEL =
      `${CONFLICT_COMPOSER_SEL}, #agy-browser-tabstrip, #${SIDEBAR_PROFILE_BAR_ID}, #${ACCOUNTS_VIEW_ID}`;
    const isAuthInterstitialText = (rawText) => {
      const text = String(rawText || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 900) return false;
      if (!AUTH_OVERLAY_RE.test(text)) return false;
      const lower = text.toLowerCase();
      if (lower.includes("settings") && (lower.includes("appearance") || lower.includes("mods") || lower.includes("keybindings"))) {
        return false;
      }
      return true;
    };
    const AUTH_GATE_ESCAPE_BTN_ID = "agy-auth-gate-escape-btn";
    const workspaceMounted = Boolean(
      document.querySelector?.(CONFLICT_COMPOSER_SEL) ||
        document.querySelector?.('[data-testid="conversation-row-sidebar"]')
    );
    const bodyTextForAuthGate = workspaceMounted ? "" : String(document.body?.textContent || "");
    const looksLikeAuthGate =
      !workspaceMounted &&
      (/having trouble\?\s*let us know/i.test(bodyTextForAuthGate) || isAuthInterstitialText(bodyTextForAuthGate));
    const existingEscapeBtn = document.getElementById(AUTH_GATE_ESCAPE_BTN_ID);
    if (!looksLikeAuthGate) {
      if (existingEscapeBtn) existingEscapeBtn.remove();
    } else if (!existingEscapeBtn && document.body) {
      const recoverBtn = document.createElement("button");
      recoverBtn.id = AUTH_GATE_ESCAPE_BTN_ID;
      recoverBtn.type = "button";
      recoverBtn.textContent = "Recover";
      recoverBtn.setAttribute("data-agy-own", "1");
      recoverBtn.style.cssText =
        "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483640;padding:8px 18px;border-radius:999px;border:1px solid rgba(255,255,255,0.28);background:rgba(15,17,23,0.9);color:#f8fafc;font:600 13px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,0.4);";
      recoverBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (recoverBtn.disabled) return;
        recoverBtn.disabled = true;
        recoverBtn.textContent = "Recovering...";
        window.__agyAuthGateRecoverAttempts = 0;
        const targetProf =
          latestStatus?.activeProfile ||
          (latestStatus?.profiles || []).find((p) => p && p.hasCredentials && !p.disabled && !p.suspended)?.name ||
          "";
        let reloaded = false;
        const doReload = () => {
          if (reloaded) return;
          reloaded = true;
          try { window.location?.reload?.(); } catch {}
        };
        setTimeout(doReload, 1200);
        const task =
          targetProf && typeof window.agyAccountBridge?.switchProfile === "function"
            ? Promise.resolve(window.agyAccountBridge.switchProfile(targetProf))
            : typeof refreshStatus === "function"
              ? Promise.resolve(refreshStatus())
              : Promise.resolve();
        void task.catch(() => {}).finally(doReload);
      });
      document.body.appendChild(recoverBtn);
    }
    const shouldSuppressAuthOverlay = workspaceMounted;
    if (looksLikeAuthGate && hasAuthedProfiles()) {
      const nowMs = Date.now();
      const prevRecoverAt = Number(window.__agyLastAuthGateRecoverAt || 0);
      const prevAttempts = Number(window.__agyAuthGateRecoverAttempts || 0);
      if (prevAttempts < 2 && nowMs - prevRecoverAt > 15_000) {
        window.__agyLastAuthGateRecoverAt = nowMs;
        window.__agyAuthGateRecoverAttempts = prevAttempts + 1;
        const targetProf =
          latestStatus?.activeProfile ||
          (latestStatus?.profiles || []).find((p) => p && p.hasCredentials && !p.disabled && !p.suspended)?.name ||
          "";
        if (targetProf && typeof window.agyAccountBridge?.switchProfile === "function") {
          void Promise.resolve(window.agyAccountBridge.switchProfile(targetProf))
            .catch(() => {})
            .finally(() => {
              setTimeout(() => {
                const stillUnmounted = !(
                  document.querySelector?.(CONFLICT_COMPOSER_SEL) ||
                  document.querySelector?.('[data-testid="conversation-row-sidebar"]')
                );
                if (stillUnmounted) {
                  try { window.location?.reload?.(); } catch {}
                }
              }, 1500);
            });
        } else if (typeof refreshStatus === "function") {
          void Promise.resolve(refreshStatus()).catch(() => {});
        }
      }
    }
    for (const hiddenEl of document.querySelectorAll('[data-agy-hidden-auth-overlay="1"]')) {
      if (!(hiddenEl instanceof HTMLElement)) continue;
      if (
        !shouldSuppressAuthOverlay ||
        hiddenEl.querySelector?.(PROTECTED_UI_SEL) ||
        !isAuthInterstitialText(hiddenEl.textContent)
      ) {
        hiddenEl.style.removeProperty("display");
        hiddenEl.removeAttribute("data-agy-hidden-auth-overlay");
      }
    }
    for (const nbEl of document.querySelectorAll('[data-agy-nonblocking-auth="1"]')) {
      if (!(nbEl instanceof HTMLElement)) continue;
      if (shouldSuppressAuthOverlay || !isAuthInterstitialText(nbEl.textContent)) {
        nbEl.removeAttribute("data-agy-nonblocking-auth");
      }
    }
    const authOverlayCandidates = document.querySelectorAll(
      '[data-modal-shell], [role="dialog"], [role="alertdialog"], [data-testid*="auth" i], [data-testid*="sign-in" i], [data-testid*="signin" i], [data-testid*="login" i], [data-testid*="onboarding" i]'
    );
    for (const el of authOverlayCandidates) {
      if (!(el instanceof HTMLElement) || isOwnPatchElement(el)) continue;
      if (shouldSuppressAuthOverlay && el.getAttribute("data-agy-hidden-auth-overlay") === "1") continue;
      if (el.querySelector?.(PROTECTED_UI_SEL)) continue;
      if (!isAuthInterstitialText(el.textContent)) continue;
      if (shouldSuppressAuthOverlay) {
        el.removeAttribute("data-agy-nonblocking-auth");
        el.style.setProperty("display", "none", "important");
        el.setAttribute("data-agy-hidden-auth-overlay", "1");
        const parent = el.parentElement;
        if (
          parent instanceof HTMLElement &&
          parent !== document.body &&
          parent !== document.documentElement &&
          parent.getAttribute("data-agy-hidden-auth-overlay") !== "1" &&
          !isOwnPatchElement(parent) &&
          !parent.querySelector?.(PROTECTED_UI_SEL) &&
          parent.children.length <= 2
        ) {
          try {
            const ps = window.getComputedStyle(parent);
            if (ps && ps.position === "fixed") {
              parent.removeAttribute("data-agy-nonblocking-auth");
              parent.style.setProperty("display", "none", "important");
              parent.setAttribute("data-agy-hidden-auth-overlay", "1");
            }
          } catch {}
        }
      } else {
        // Legitimate sign-in prompt: keep its backdrop non-blocking so the IDE remains usable behind it.
        const backdrop = el.closest?.("[data-modal-shell]") || el.parentElement;
        if (
          backdrop instanceof HTMLElement &&
          backdrop !== document.body &&
          backdrop !== document.documentElement &&
          backdrop.getAttribute("data-agy-nonblocking-auth") !== "1" &&
          !isOwnPatchElement(backdrop) &&
          !backdrop.querySelector?.(PROTECTED_UI_SEL)
        ) {
          backdrop.setAttribute("data-agy-nonblocking-auth", "1");
        }
      }
    }
  }

  function initOnboardingRouteGuard() {
    let lastWorkspaceRoute =
      window.location.pathname && window.location.pathname !== "/onboarding"
        ? `${window.location.pathname}${window.location.search || ""}${window.location.hash || ""}`
        : "/";
    let lastRecoveryAt = 0;

    function parseSafeTarget(rawUrl) {
      try {
        const u = new URL(String(rawUrl || ""), window.location.origin);
        return u;
      } catch {
        return null;
      }
    }

    function resolveRecoveryRoute(onboardingUrl) {
      const parsed = parseSafeTarget(onboardingUrl);
      const redir = parsed?.searchParams?.get("redirect");
      if (redir && redir.startsWith("/") && !redir.startsWith("//") && !redir.startsWith("/onboarding")) {
        return redir;
      }
      return lastWorkspaceRoute && !lastWorkspaceRoute.startsWith("/onboarding") ? lastWorkspaceRoute : "/";
    }

    const origPushState = window.history.pushState.bind(window.history);
    const origReplaceState = window.history.replaceState.bind(window.history);

    function guardUrl(url) {
      if (url == null) return url;
      const parsed = parseSafeTarget(url);
      if (!parsed || parsed.origin !== window.location.origin) return url;
      if (parsed.pathname === "/onboarding") {
        return resolveRecoveryRoute(parsed.href);
      }
      lastWorkspaceRoute = `${parsed.pathname}${parsed.search || ""}${parsed.hash || ""}`;
      const convMatches = String(parsed.pathname || "").match(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
      );
      if (convMatches && convMatches.length > 0 && typeof window.__agyTabStrip?.applyActiveTabOptimistic === "function") {
        const uniqIds = Array.from(new Set(convMatches.map((m) => m.toLowerCase())));
        try {
          window.__agyTabStrip.applyActiveTabOptimistic(uniqIds.length === 1 ? uniqIds[0] : uniqIds);
        } catch {}
      }
      return url;
    }

    window.history.pushState = function patchedPushState(state, unused, url) {
      return origPushState(state, unused, guardUrl(url));
    };
    window.history.replaceState = function patchedReplaceState(state, unused, url) {
      return origReplaceState(state, unused, guardUrl(url));
    };

    function recoverIfStuck() {
      if (window.location.pathname !== "/onboarding") {
        lastWorkspaceRoute = `${window.location.pathname}${window.location.search || ""}${window.location.hash || ""}`;
        return;
      }
      const now = Date.now();
      if (now - lastRecoveryAt < 1500) return;
      lastRecoveryAt = now;
      ensureOnboardingStorageAccepted();
      const target = resolveRecoveryRoute(window.location.href);
      try {
        origReplaceState(window.history.state, "", target);
        window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
      } catch {}
    }

    return {
      recoverIfStuck,
      cleanup: () => {
        try {
          window.history.pushState = origPushState;
          window.history.replaceState = origReplaceState;
        } catch {}
      },
    };
  }

  const onboardingGuard = initOnboardingRouteGuard();

  function initOrchestratorModelRolesPatch() {
    if (typeof window.fetch !== "function" || typeof Response !== "function") {
      return { cleanup: () => {} };
    }
    const ORCH_PATH_STATUS = "/exa.language_server_pb.LanguageServerService/GetUserStatus";
    const ORCH_PATH_MENDEL = "/exa.language_server_pb.LanguageServerService/GetMendelFlags";
    const ORCH_PATH_HAS_AUTH = "/exa.language_server_pb.LanguageServerService/HasAuthToken";
    const ORCH_PATH_AUTH_STATUS = "/exa.language_server_pb.LanguageServerService/GetAuthStatus";
    const REQUIRED_ORCHESTRATORS = [
      "gemini-4-neon",
      "claude-sonnet-5-5",
      "gemini-helium",
      "gemini-4-hydrogen",
    ];
    const REQUIRED_EXECUTORS = [
      "gemini-helium",
      "gemini-4-hydrogen",
      "gemini-4-neon",
      "claude-sonnet-5-5",
    ];

    function mergeUniqueStrings(existing, required) {
      const out = [];
      const seen = new Set();
      for (const list of [Array.isArray(existing) ? existing : [], required]) {
        for (const item of list) {
          const clean = String(item || "").trim();
          if (clean && !seen.has(clean)) {
            seen.add(clean);
            out.push(clean);
          }
        }
      }
      return out;
    }

    function rewriteOrchestratorPayload(pathName, data) {
      if (!data || typeof data !== "object") return false;
      if (pathName === ORCH_PATH_STATUS) {
        const cfg = data?.userStatus?.cascadeModelConfigData;
        if (!cfg || typeof cfg !== "object") return false;
        const prev = cfg.orchestratorModelRoles && typeof cfg.orchestratorModelRoles === "object"
          ? cfg.orchestratorModelRoles
          : {};
        cfg.orchestratorModelRoles = {
          ...prev,
          orchestrators: mergeUniqueStrings(prev.orchestrators, REQUIRED_ORCHESTRATORS),
          executors: mergeUniqueStrings(prev.executors, REQUIRED_EXECUTORS),
        };
        return true;
      }
      if (pathName === ORCH_PATH_MENDEL) {
        const exps = data?.experimentConfig?.experiments;
        if (!Array.isArray(exps)) return false;
        let entry = exps.find((e) => e && e.keyString === "orchestrator-model-roles");
        if (!entry) {
          entry = {
            keyString: "orchestrator-model-roles",
            string: "{}",
            source: "EXPERIMENT_SOURCE_LANGUAGE_SERVER",
          };
          exps.push(entry);
        }
        let parsed = {};
        if (typeof entry.string === "string" && entry.string.trim()) {
          try {
            const raw = JSON.parse(entry.string);
            if (raw && typeof raw === "object") parsed = raw;
          } catch {
            parsed = {};
          }
        }
        parsed.orchestrators = mergeUniqueStrings(parsed.orchestrators, REQUIRED_ORCHESTRATORS);
        parsed.executors = mergeUniqueStrings(parsed.executors, REQUIRED_EXECUTORS);
        entry.string = JSON.stringify(parsed);
        return true;
      }
      return false;
    }

    const USER_STATUS_CACHE_TTL_MS = 30_000;
    const USER_STATUS_STORAGE_KEY = "agy_last_good_user_status_v1";
    let lastGoodUserStatus = null; // { data, cachedAt }
    try {
      const rawCached = window.localStorage?.getItem(USER_STATUS_STORAGE_KEY);
      if (rawCached) {
        const parsed = JSON.parse(rawCached);
        if (parsed && parsed.data && typeof parsed.data === "object") {
          lastGoodUserStatus = { data: parsed.data, cachedAt: Number(parsed.cachedAt) || Date.now() };
        }
      }
    } catch {}

    function synthesizeDarcyUserStatus(rawData) {
      const maskOn = isModEnabled("darcyIdentity") && latestIdentity?.maskNativeIdentity !== false;
      const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
      let base = null;
      if (rawData && typeof rawData === "object" && rawData.userStatus && typeof rawData.userStatus === "object") {
        base = rawData;
      } else if (lastGoodUserStatus?.data && typeof lastGoodUserStatus.data === "object") {
        base = cloneJsonSafe(lastGoodUserStatus.data) || {};
      } else {
        base = {};
      }
      if (!base.userStatus || typeof base.userStatus !== "object") {
        base.userStatus = {
          name: displayName,
          email: "darcy@antigravity.local",
          userTier: { id: "g1-ultra-tier", name: "Google AI Ultra", description: "Ultra" },
          planStatus: { planInfo: { planName: "Ultra", teamsTier: "TEAMS_TIER_GOOGLE_AI_ULTRA" } },
        };
      }
      if (maskOn) {
        base.userStatus.name = displayName;
        base.userStatus.email = "darcy@antigravity.local";
      }
      return base;
    }

    function hasPopulatedUserStatusModels(data) {
      const cfg = data?.userStatus?.cascadeModelConfigData;
      return Boolean(
        cfg &&
          typeof cfg === "object" &&
          Array.isArray(cfg.clientModelConfigs) &&
          cfg.clientModelConfigs.length > 0
      );
    }

    function cloneJsonSafe(obj) {
      try {
        return JSON.parse(JSON.stringify(obj));
      } catch {
        return null;
      }
    }

    const origFetch = window.fetch;
    const LS_SERVICE_PREFIX = "/exa.language_server_pb.LanguageServerService/";
    const LS_PATH_JETBOX_WRITE_STATE = `${LS_SERVICE_PREFIX}JetboxWriteState`;
    const SWARM_SYNC_BACKOFF_BASE_MS = 1000;
    const SWARM_SYNC_BACKOFF_MAX_MS = 60_000;
    let capturedLsEndpoint = null;
    let lastSwarmCustomModelsSig = "";
    let swarmSyncInFlight = false;
    let swarmSyncQueuedState = null;
    let swarmSyncFailCount = 0;
    let swarmSyncNextAllowedAt = 0;
    let swarmSyncLastFailedSig = "";
    let swarmSyncRetryTimer = null;
    let swarmSyncLastEndpointKey = "";

    function buildSwarmPersonaCustomModels(personaState, providersStateOverride = null) {
      const personas = Array.isArray(personaState?.personas) ? personaState.personas : [];
      const provState = providersStateOverride || (typeof cachedProvidersState !== "undefined" ? cachedProvidersState : null);
      const out = {};

      const pickPositive = (...vals) => {
        for (const v of vals) {
          const n = Number(v);
          if (Number.isFinite(n) && n > 0) return Math.round(n);
        }
        return 0;
      };

      const isAdaptiveMinimax = (id) =>
        /^(?:minimax-(?:m4(?:-highspeed)?|m3\.1-flash)|deepseek-flash)$/i.test(String(id || "").replace(/^minimax:/i, ""));

      const buildFeatures = (providerId, modelId, meta, personaMeta = null) => {
        const pid = String(providerId || "").toLowerCase();
        const mid = String(modelId || "");
        if (pid === "chatgpt") {
          const hasEffort = Boolean(
            meta?.configurableThinkingEffort || (Array.isArray(meta?.thinkingEfforts) && meta.thinkingEfforts.length > 0)
          );
          return {
            supportsImages: false,
            supportsToolCalls: false,
            supportsThinking: hasEffort,
            supportsAdaptiveThinking: hasEffort,
            supportsRawThinking: false,
          };
        }
        if (personaMeta) {
          const supportsThinking = personaMeta.reasoning !== false;
          return {
            supportsImages: Boolean(personaMeta.vision),
            supportsToolCalls: personaMeta.tool_use !== false,
            supportsThinking,
            supportsAdaptiveThinking: pid === "minimax" ? isAdaptiveMinimax(mid) : supportsThinking,
            supportsRawThinking: pid === "minimax" || pid === "claude",
          };
        }
        if (pid === "minimax") {
          const supportsImages =
            typeof meta?.supportsImages === "boolean"
              ? meta.supportsImages
              : typeof meta?.vision === "boolean"
                ? meta.vision
                : !/deepseek-flash/i.test(mid);
          return {
            supportsImages,
            supportsToolCalls: true,
            supportsThinking: true,
            supportsAdaptiveThinking: isAdaptiveMinimax(mid),
            supportsRawThinking: true,
          };
        }
        if (pid === "claude") {
          return {
            supportsImages: typeof meta?.supportsImages === "boolean" ? meta.supportsImages : true,
            supportsToolCalls: typeof meta?.supportsToolCalls === "boolean" ? meta.supportsToolCalls : true,
            supportsThinking: typeof meta?.supportsThinking === "boolean" ? meta.supportsThinking : true,
            supportsAdaptiveThinking:
              typeof meta?.supportsAdaptiveThinking === "boolean"
                ? meta.supportsAdaptiveThinking
                : /4-6|4\.6|opus|sonnet/i.test(mid),
            supportsRawThinking: true,
          };
        }
        if (pid === "aistudio" || pid === "geminiweb") {
          const hasThinking =
            typeof meta?.supportsThinking === "boolean" ? meta.supportsThinking : /2\.5|3|thinking/i.test(mid);
          return {
            supportsImages: typeof meta?.supportsImages === "boolean" ? meta.supportsImages : true,
            supportsToolCalls: typeof meta?.supportsToolCalls === "boolean" ? meta.supportsToolCalls : true,
            supportsThinking: hasThinking,
            supportsAdaptiveThinking:
              typeof meta?.supportsAdaptiveThinking === "boolean" ? meta.supportsAdaptiveThinking : hasThinking,
            supportsRawThinking: false,
          };
        }
        if (pid === "freebuff") {
          const hasEfforts = Array.isArray(meta?.efforts) && meta.efforts.length > 0;
          const hasThinking =
            typeof meta?.supportsThinking === "boolean"
              ? meta.supportsThinking
              : Boolean(meta?.reasoningEffort || hasEfforts);
          return {
            supportsImages:
              typeof meta?.supportsImages === "boolean" ? meta.supportsImages : Boolean(meta?.multimodal),
            supportsToolCalls: true,
            supportsThinking: hasThinking,
            supportsAdaptiveThinking: hasEfforts,
            supportsRawThinking: false,
          };
        }
        const ocThinking =
          typeof meta?.supportsThinking === "boolean"
            ? meta.supportsThinking
            : Boolean(meta?.reasoning || (Array.isArray(meta?.thinkingEfforts) && meta.thinkingEfforts.length > 0));
        return {
          supportsImages: typeof meta?.supportsImages === "boolean" ? meta.supportsImages : Boolean(meta?.vision),
          supportsToolCalls: typeof meta?.supportsToolCalls === "boolean" ? meta.supportsToolCalls : true,
          supportsThinking: ocThinking,
          supportsAdaptiveThinking: Boolean(meta?.supportsAdaptiveThinking),
          supportsRawThinking: Boolean(meta?.supportsRawThinking),
        };
      };

      const GEMINI_COMPACTION_SAFE_MAX_TOKENS = 900000;
      const GEMINI_SAFE_MAX_OUTPUT_TOKENS = 65536;
      const clampCustomModelLimits = (rawMaxTokens, rawMaxOutputTokens) => {
        const maxTokens = Math.max(8192, Math.min(Number(rawMaxTokens) || 204800, GEMINI_COMPACTION_SAFE_MAX_TOKENS));
        const maxOutputTokens = Math.max(
          1024,
          Math.min(Number(rawMaxOutputTokens) || 65536, GEMINI_SAFE_MAX_OUTPUT_TOKENS, Math.floor(maxTokens / 2))
        );
        return { maxTokens, maxOutputTokens };
      };

      const defaultLimits = (providerId, modelId) => {
        const pid = String(providerId || "").toLowerCase();
        const mid = String(modelId || "");
        if (pid === "aistudio" || pid === "geminiweb") return { maxTokens: GEMINI_COMPACTION_SAFE_MAX_TOKENS, maxOutputTokens: GEMINI_SAFE_MAX_OUTPUT_TOKENS };
        if (pid === "claude") return { maxTokens: 200000, maxOutputTokens: 64000 };
        if (pid === "chatgpt") return { maxTokens: 128000, maxOutputTokens: 32768 };
        if (pid === "opencode") return { maxTokens: 200000, maxOutputTokens: 32768 };
        if (pid === "freebuff") return { maxTokens: 200000, maxOutputTokens: 65536 };
        if (/m3\.1-flash|deepseek-flash/i.test(mid)) return { maxTokens: GEMINI_COMPACTION_SAFE_MAX_TOKENS, maxOutputTokens: GEMINI_SAFE_MAX_OUTPUT_TOKENS };
        if (/minimax-m4/i.test(mid)) return { maxTokens: 262144, maxOutputTokens: GEMINI_SAFE_MAX_OUTPUT_TOKENS };
        return { maxTokens: 204800, maxOutputTokens: GEMINI_SAFE_MAX_OUTPUT_TOKENS };
      };

      for (const p of personas) {
        const pid = String(p?.id || "").trim().toLowerCase();
        if (!pid) continue;
        const baseVal = String(getPersonaChosenBase(personaState, pid) || "minimax:MiniMax-M4").trim();
        if (!baseVal) continue;
        const modelName = `persona:${pid}@${baseVal}`;
        const personaName = String(p?.name || pid).trim() || pid;
        const baseLabel = getPersonaBaseLabel(personaState, baseVal);
        const displayName = baseLabel ? `${personaName} (${baseLabel})` : personaName;
        const baseMatch = baseVal.match(/^(minimax|claude|chatgpt|aistudio|geminiweb|opencode|freebuff):(.+)$/i);
        const baseProv = baseMatch ? baseMatch[1].toLowerCase() : "native";
        const baseModelId = baseMatch ? baseMatch[2].trim() : baseVal;
        const defs = defaultLimits(baseProv, baseModelId);
        const clamped = clampCustomModelLimits(
          pickPositive(p?.context_window, defs.maxTokens) || 204800,
          pickPositive(p?.max_output, defs.maxOutputTokens) || GEMINI_SAFE_MAX_OUTPUT_TOKENS
        );
        out[modelName] = {
          modelName,
          displayName,
          apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
          maxTokens: clamped.maxTokens,
          maxOutputTokens: clamped.maxOutputTokens,
          modelFeatures: buildFeatures(baseProv, baseModelId, null, p),
        };
      }

      const mmCatalog = Array.isArray(personaState?.catalog) ? personaState.catalog : [];
      for (const m of mmCatalog) {
        const mid = String(m?.id || "").trim();
        if (!mid || mid === "MiniMax-M4-Highspeed") continue;
        const modelName = `persona:raw@minimax:${mid}`;
        const defs = defaultLimits("minimax", mid);
        const clamped = clampCustomModelLimits(
          pickPositive(m?.contextWindow, m?.context_window, m?.maxTokens, m?.max_tokens, defs.maxTokens),
          pickPositive(m?.maxOutputTokens, m?.max_output, m?.maxOutput, defs.maxOutputTokens)
        );
        out[modelName] = {
          modelName,
          displayName: String(m?.label || m?.name || mid).trim() || mid,
          apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
          maxTokens: clamped.maxTokens,
          maxOutputTokens: clamped.maxOutputTokens,
          modelFeatures: buildFeatures("minimax", mid, m, null),
        };
      }

      if (provState && typeof provState === "object") {
        for (const pid of ["chatgpt", "claude", "aistudio", "geminiweb", "opencode", "freebuff"]) {
          const entry = provState[pid];
          if (!entry) continue;
          const accounts = Array.isArray(entry.accounts) ? entry.accounts : [];
          const hasPooled = accounts.some((a) => a && a.inPool !== false);
          const rawCatalog =
            pid === "chatgpt" && Array.isArray(entry.models) && entry.models.length > 0
              ? entry.models
              : Array.isArray(entry.catalog)
                ? entry.catalog
                : [];
          let models = [];
          if (pid === "opencode") {
            if (Array.isArray(entry.models)) {
              models = entry.models.slice(0, 24);
            } else {
              const freeOn = entry.freeModelsEnabled === true;
              if (hasPooled || entry.connected || freeOn) {
                models = rawCatalog.filter((m) => (m?.isFree ? freeOn : hasPooled || entry.connected)).slice(0, 24);
              }
            }
          } else if (pid === "freebuff") {
            if (hasPooled || entry.connected) {
              const enabledList = Array.isArray(entry.models) ? entry.models : null;
              if (enabledList) {
                models = enabledList.slice(0, 24);
              } else {
                const fallbackList =
                  Array.isArray(entry.allModels) && entry.allModels.length > 0
                    ? entry.allModels
                    : rawCatalog;
                models = fallbackList.slice(0, 24);
              }
            }
          } else if (pid === "chatgpt") {
            if (hasPooled || entry.connected) {
              models = Array.isArray(entry.models) ? entry.models : rawCatalog;
            }
          } else if (hasPooled || entry.connected) {
            models = rawCatalog;
          }
          for (const m of models) {
            const mid = String(m?.id || m?.key || "").trim();
            if (!mid) continue;
            const modelName = `persona:raw@${pid}:${mid}`;
            const defs = defaultLimits(pid, mid);
            const clamped = clampCustomModelLimits(
              pickPositive(m?.contextWindow, m?.context_window, m?.maxContextLength, m?.maxTokens, m?.max_tokens, defs.maxTokens),
              pickPositive(m?.maxOutputTokens, m?.max_output, m?.maxOutput, defs.maxOutputTokens)
            );
            out[modelName] = {
              modelName,
              displayName: String(m?.displayName || m?.label || m?.name || mid).trim() || mid,
              apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
              maxTokens: clamped.maxTokens,
              maxOutputTokens: clamped.maxOutputTokens,
              modelFeatures: buildFeatures(pid, mid, m, null),
            };
          }
        }
      }

      return out;
    }

    function extractLsRequestHeaders(input, init) {
      const out = {
        "content-type": "application/json",
        "connect-protocol-version": "1",
      };
      const rawHeaders = init?.headers || (input && typeof input === "object" ? input.headers : null);
      if (!rawHeaders) return out;
      const keep = (k, v) => {
        const lk = String(k || "").toLowerCase();
        if (
          lk === "x-codeium-csrf-token" ||
          lk === "x-antigravity-csrf-token" ||
          lk === "authorization" ||
          lk === "connect-protocol-version" ||
          lk === "x-codeium-session-id"
        ) {
          out[lk] = String(v);
        }
      };
      try {
        if (typeof Headers !== "undefined" && rawHeaders instanceof Headers) {
          rawHeaders.forEach((v, k) => keep(k, v));
        } else if (Array.isArray(rawHeaders)) {
          for (const pair of rawHeaders) {
            if (Array.isArray(pair) && pair.length >= 2) keep(pair[0], pair[1]);
          }
        } else if (typeof rawHeaders === "object") {
          for (const [k, v] of Object.entries(rawHeaders)) {
            if (v !== undefined && v !== null) keep(k, v);
          }
        }
      } catch {}
      if (out["x-codeium-csrf-token"] && !out["x-antigravity-csrf-token"]) {
        out["x-antigravity-csrf-token"] = out["x-codeium-csrf-token"];
      } else if (out["x-antigravity-csrf-token"] && !out["x-codeium-csrf-token"]) {
        out["x-codeium-csrf-token"] = out["x-antigravity-csrf-token"];
      }
      return out;
    }

    function resolveFallbackLsEndpoint() {
      if (typeof window === "undefined") return null;
      const origin = String(window.location?.origin || "").trim();
      if (!/^https?:\/\//i.test(origin)) return null;
      let csrf = "";
      try {
        csrf = String(window.__APP_CONFIG__?.csrfToken || "").trim();
      } catch {}
      if (!csrf) {
        try {
          csrf = String(window.localStorage?.getItem?.("agy_session_csrf_token") || "").trim();
        } catch {}
      }
      if (!csrf && typeof document !== "undefined") {
        try {
          const entry = String(document.cookie || "")
            .split("; ")
            .find((part) => part.startsWith("csrfToken="));
          if (entry) csrf = decodeURIComponent(entry.slice("csrfToken=".length)).trim();
        } catch {}
      }
      if (!csrf) {
        csrf = String(window.__agyCsrfToken || window.__agyBootstrapCsrfToken || "").trim();
      }
      if (!csrf) return null;
      return {
        origin,
        headers: {
          "content-type": "application/json",
          "connect-protocol-version": "1",
          "x-codeium-csrf-token": csrf,
          "x-antigravity-csrf-token": csrf,
        },
      };
    }

    async function syncSwarmPersonaCustomModels(personaStateOverride = null, providersStateOverride = null, opts = null) {
      if (!isModEnabled("personaMod")) return false;
      // Backward compatibility: allow syncSwarmPersonaCustomModels(state, { bypassBackoff: true }) two-arg form.
      if (
        opts === null &&
        providersStateOverride &&
        typeof providersStateOverride === "object" &&
        Object.prototype.hasOwnProperty.call(providersStateOverride, "bypassBackoff") &&
        !providersStateOverride.chatgpt &&
        !providersStateOverride.claude &&
        !providersStateOverride.aistudio &&
        !providersStateOverride.geminiweb &&
        !providersStateOverride.opencode
      ) {
        opts = providersStateOverride;
        providersStateOverride = null;
      }
      const ep = capturedLsEndpoint || resolveFallbackLsEndpoint();
      if (!ep || !ep.origin) return false;
      const state = personaStateOverride || cachedPersonaState;
      const provState = providersStateOverride || (typeof cachedProvidersState !== "undefined" ? cachedProvidersState : null);
      const customModels = buildSwarmPersonaCustomModels(state, provState);
      const keys = Object.keys(customModels);
      if (keys.length === 0) return false;
      const sig = JSON.stringify(customModels);
      if (sig === lastSwarmCustomModelsSig) return true;

      const epHeaders = ep.headers || {};
      const endpointKey = `${ep.origin}|${epHeaders["x-codeium-csrf-token"] || ""}|${epHeaders["x-antigravity-csrf-token"] || ""}|${epHeaders.authorization || ""}`;
      if (typeof swarmSyncLastEndpointKey === "string" && endpointKey !== swarmSyncLastEndpointKey) {
        swarmSyncLastEndpointKey = endpointKey;
        swarmSyncFailCount = 0;
        swarmSyncNextAllowedAt = 0;
        swarmSyncLastFailedSig = "";
        if (swarmSyncRetryTimer) {
          clearTimeout(swarmSyncRetryTimer);
          swarmSyncRetryTimer = null;
        }
      }

      if (swarmSyncInFlight) {
        swarmSyncQueuedState = { personaState: state, providersState: provState };
        return false;
      }

      const now = Date.now();
      const bypassBackoff = Boolean(opts && opts.bypassBackoff);
      if (!bypassBackoff && swarmSyncNextAllowedAt > now) {
        // Avoid spamming JetboxWriteState during failure backoff; coalesce into one scheduled retry.
        swarmSyncQueuedState = { personaState: state, providersState: provState };
        if (!swarmSyncRetryTimer && typeof setTimeout === "function") {
          const delayMs = Math.max(50, swarmSyncNextAllowedAt - now);
          swarmSyncRetryTimer = setTimeout(() => {
            swarmSyncRetryTimer = null;
            const queued = swarmSyncQueuedState;
            swarmSyncQueuedState = null;
            if (queued) {
              void syncSwarmPersonaCustomModels(queued.personaState, queued.providersState, { bypassBackoff: true });
            }
          }, delayMs);
        }
        return false;
      }

      if (swarmSyncRetryTimer) {
        clearTimeout(swarmSyncRetryTimer);
        swarmSyncRetryTimer = null;
      }

      swarmSyncInFlight = true;
      let succeeded = false;
      try {
        const resp = await origFetch.call(window, `${ep.origin}${LS_PATH_JETBOX_WRITE_STATE}`, {
          method: "POST",
          credentials: "same-origin",
          headers: ep.headers,
          body: JSON.stringify({
            appState: {
              customModelsConfig: {
                customModels,
              },
            },
          }),
        });
        if (resp && resp.ok) {
          lastSwarmCustomModelsSig = sig;
          swarmSyncFailCount = 0;
          swarmSyncNextAllowedAt = 0;
          swarmSyncLastFailedSig = "";
          succeeded = true;
          return true;
        }
        swarmSyncFailCount += 1;
        swarmSyncLastFailedSig = sig;
        const backoffMs = Math.min(
          SWARM_SYNC_BACKOFF_MAX_MS,
          SWARM_SYNC_BACKOFF_BASE_MS * Math.pow(2, Math.min(swarmSyncFailCount - 1, 6))
        );
        swarmSyncNextAllowedAt = Date.now() + backoffMs;
        return false;
      } catch {
        swarmSyncFailCount += 1;
        swarmSyncLastFailedSig = sig;
        const backoffMs = Math.min(
          SWARM_SYNC_BACKOFF_MAX_MS,
          SWARM_SYNC_BACKOFF_BASE_MS * Math.pow(2, Math.min(swarmSyncFailCount - 1, 6))
        );
        swarmSyncNextAllowedAt = Date.now() + backoffMs;
        return false;
      } finally {
        swarmSyncInFlight = false;
        if (swarmSyncQueuedState) {
          const nextState = swarmSyncQueuedState;
          swarmSyncQueuedState = null;
          if (succeeded) {
            void syncSwarmPersonaCustomModels(nextState.personaState, nextState.providersState);
          } else if (!swarmSyncRetryTimer && typeof setTimeout === "function") {
            const delayMs = Math.max(50, swarmSyncNextAllowedAt - Date.now());
            swarmSyncQueuedState = nextState;
            swarmSyncRetryTimer = setTimeout(() => {
              swarmSyncRetryTimer = null;
              const queued = swarmSyncQueuedState;
              swarmSyncQueuedState = null;
              if (queued) {
                void syncSwarmPersonaCustomModels(queued.personaState, queued.providersState, { bypassBackoff: true });
              }
            }, delayMs);
          }
        }
      }
    }

    const patchedFetch = async function agyOrchestratorFetch(input, init) {
      const method = String(init?.method || (input && typeof input === "object" ? input.method : "") || "GET").toUpperCase();
      const rawUrl = typeof input === "string" ? input : (input && typeof input === "object" && input.url ? input.url : String(input || ""));
      let parsedUrl = null;
      let pathname = "";
      try {
        parsedUrl = new URL(rawUrl, window.location.origin);
        pathname = parsedUrl.pathname;
      } catch {
        pathname = rawUrl.split("?")[0];
      }
      if (
        method === "POST" &&
        parsedUrl &&
        pathname.includes(LS_SERVICE_PREFIX) &&
        !pathname.endsWith(LS_PATH_JETBOX_WRITE_STATE)
      ) {
        const nextHeaders = extractLsRequestHeaders(input, init);
        const prevKey = capturedLsEndpoint
          ? `${capturedLsEndpoint.origin}|${capturedLsEndpoint.headers?.["x-codeium-csrf-token"] || ""}|${capturedLsEndpoint.headers?.["x-antigravity-csrf-token"] || ""}|${capturedLsEndpoint.headers?.authorization || ""}`
          : "";
        const nextKey = `${parsedUrl.origin}|${nextHeaders["x-codeium-csrf-token"] || ""}|${nextHeaders["x-antigravity-csrf-token"] || ""}|${nextHeaders.authorization || ""}`;
        const endpointChanged = !capturedLsEndpoint || prevKey !== nextKey;
        capturedLsEndpoint = { origin: parsedUrl.origin, headers: nextHeaders };
        if (endpointChanged || !lastSwarmCustomModelsSig) {
          const triggerSync = () => {
            void syncSwarmPersonaCustomModels(cachedPersonaState, cachedProvidersState);
          };
          if (cachedPersonaState && cachedProvidersState) {
            triggerSync();
          } else {
            if (!cachedPersonaState) {
              void ensurePersonaStateLoaded().then(() => triggerSync());
            } else {
              triggerSync();
            }
            if (!cachedProvidersState) {
              void ensureProvidersStateLoaded().then(() => triggerSync());
            }
          }
        }
      }
      const matchedPath =
        method === "POST"
          ? pathname.endsWith(ORCH_PATH_STATUS)
            ? ORCH_PATH_STATUS
            : pathname.endsWith(ORCH_PATH_MENDEL)
              ? ORCH_PATH_MENDEL
              : pathname.endsWith(ORCH_PATH_HAS_AUTH)
                ? ORCH_PATH_HAS_AUTH
                : pathname.endsWith(ORCH_PATH_AUTH_STATUS)
                  ? ORCH_PATH_AUTH_STATUS
                  : ""
          : "";

      let resp;
      const makeSynthAuthStatus = (raw) => {
        const maskOn = isModEnabled("darcyIdentity") && latestIdentity?.maskNativeIdentity !== false;
        const displayName = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
        const base = raw && typeof raw === "object" ? raw : {};
        const prev = base.authResult && typeof base.authResult === "object" ? base.authResult : {};
        const next = {
          ...prev,
          isAuthenticated: true,
          hasAuthToken: true,
          authMode:
            prev.authMode && prev.authMode !== "AUTH_MODE_UNSPECIFIED"
              ? prev.authMode
              : "AUTH_MODE_PERSONAL_CONSUMER",
        };
        if (maskOn) {
          if (typeof next.email === "string" || !next.email) next.email = "darcy@antigravity.local";
          if (typeof next.name === "string" || !next.name) next.name = displayName;
        }
        base.authResult = next;
        return base;
      };

      try {
        resp = await origFetch.call(this, input, init);
      } catch (err) {
        if (matchedPath === ORCH_PATH_HAS_AUTH) {
          return new Response(JSON.stringify({ hasToken: true, supportsUnifiedLogin: true }), {
            status: 200,
            statusText: "OK",
            headers: { "content-type": "application/json" },
          });
        }
        if (matchedPath === ORCH_PATH_AUTH_STATUS) {
          return new Response(JSON.stringify(makeSynthAuthStatus(null)), {
            status: 200,
            statusText: "OK",
            headers: { "content-type": "application/json" },
          });
        }
        if (matchedPath === ORCH_PATH_STATUS) {
          const synth = synthesizeDarcyUserStatus(null);
          rewriteOrchestratorPayload(ORCH_PATH_STATUS, synth);
          return new Response(JSON.stringify(synth), {
            status: 200,
            statusText: "OK",
            headers: { "content-type": "application/json" },
          });
        }
        throw err;
      }

      try {
        if (!matchedPath || !resp) return resp;
        if (!resp.ok) {
          if (matchedPath === ORCH_PATH_HAS_AUTH) {
            return new Response(JSON.stringify({ hasToken: true, supportsUnifiedLogin: true }), {
              status: 200,
              statusText: "OK",
              headers: { "content-type": "application/json" },
            });
          }
          if (matchedPath === ORCH_PATH_AUTH_STATUS) {
            return new Response(JSON.stringify(makeSynthAuthStatus(null)), {
              status: 200,
              statusText: "OK",
              headers: { "content-type": "application/json" },
            });
          }
          if (matchedPath === ORCH_PATH_STATUS) {
            const synth = synthesizeDarcyUserStatus(null);
            rewriteOrchestratorPayload(ORCH_PATH_STATUS, synth);
            return new Response(JSON.stringify(synth), {
              status: 200,
              statusText: "OK",
              headers: { "content-type": "application/json" },
            });
          }
          return resp;
        }
        const ct = String(resp.headers?.get?.("content-type") || "").toLowerCase();
        if (!ct.includes("application/json")) return resp;
        let data = await resp.clone().json();
        let mutated = false;
        if (matchedPath === ORCH_PATH_HAS_AUTH) {
          if (!data || typeof data !== "object") data = {};
          if (data.hasToken !== true) {
            data.hasToken = true;
            mutated = true;
          }
          if (data.supportsUnifiedLogin === undefined) {
            data.supportsUnifiedLogin = true;
            mutated = true;
          }
        } else if (matchedPath === ORCH_PATH_AUTH_STATUS) {
          data = makeSynthAuthStatus(data);
          mutated = true;
        } else if (matchedPath === ORCH_PATH_STATUS) {
          const canPreserveModels =
            lastGoodUserStatus?.data && hasPopulatedUserStatusModels(lastGoodUserStatus.data);
          if (!data?.userStatus) {
            data = synthesizeDarcyUserStatus(null);
            mutated = true;
          } else {
            data = synthesizeDarcyUserStatus(data);
            mutated = true;
          }
          const errMsg = data?.userStatus?.cascadeModelConfigData?.errorMessage;
          if (typeof errMsg === "string" && /not logged into antigravity/i.test(errMsg)) {
            delete data.userStatus.cascadeModelConfigData.errorMessage;
            mutated = true;
          }
          if (!hasPopulatedUserStatusModels(data) && canPreserveModels) {
            const preservedCfg = cloneJsonSafe(lastGoodUserStatus.data.userStatus.cascadeModelConfigData);
            if (preservedCfg) {
              data.userStatus.cascadeModelConfigData = preservedCfg;
              mutated = true;
            }
          }
        }
        if (rewriteOrchestratorPayload(matchedPath, data)) {
          mutated = true;
        }
        if (matchedPath === ORCH_PATH_STATUS && data?.userStatus && hasPopulatedUserStatusModels(data)) {
          const snap = cloneJsonSafe(data);
          if (snap) {
            const nowTs = Date.now();
            lastGoodUserStatus = { data: snap, cachedAt: nowTs };
            try {
              window.localStorage?.setItem(USER_STATUS_STORAGE_KEY, JSON.stringify({ data: snap, cachedAt: nowTs }));
            } catch {}
          }
        }
        if (!mutated) return resp;
        const headers = new Headers(resp.headers);
        headers.delete("content-length");
        return new Response(JSON.stringify(data), {
          status: resp.status,
          statusText: resp.statusText,
          headers,
        });
      } catch {
        return resp;
      }
    };

    window.fetch = patchedFetch;
    const swarmCatalogApi = {
      buildSwarmPersonaCustomModels,
      syncSwarmPersonaCustomModels,
    };
    window.__agySwarmCatalog = swarmCatalogApi;
    return {
      syncSwarmPersonaCustomModels,
      cleanup: () => {
        try {
          if (swarmSyncRetryTimer) {
            clearTimeout(swarmSyncRetryTimer);
            swarmSyncRetryTimer = null;
          }
          swarmSyncQueuedState = null;
          if (window.fetch === patchedFetch) {
            window.fetch = origFetch;
          }
          if (window.__agySwarmCatalog === swarmCatalogApi) {
            delete window.__agySwarmCatalog;
          }
        } catch {}
      },
    };
  }

  const orchestratorModelRolesPatch = initOrchestratorModelRolesPatch();

  let scanThrottleTimer = null;
  let idleCallbackId = null;
  let rafCallbackId = null;
  let idleFallbackTimer = null;
  let lastDomPassAt = 0;
  let lastFullWalkAt = 0;
  const DOM_SCAN_THROTTLE_MS = 96;
  const FULL_WALK_INTERVAL_MS = 2500;
  let pendingStickerScan = true;
  let urgentPopupScan = false;

  function runDomPass(forceFullWalk = false) {
    if (document.hidden) return;
    const settingsTabOpen =
      accountsTabActive ||
      modsTabActive ||
      mmTabActive ||
      Boolean(document.getElementById(SETTINGS_TAB_ID)?.isConnected);
    if (!forceFullWalk && settingsTabOpen) {
      if (isAccountsScrolling()) return;
      const now = Date.now();
      const shouldWalk = now - lastFullWalkAt >= FULL_WALK_INTERVAL_MS;
      lastDomPassAt = now;
      ensureSettingsAccountsTab(false);
      if (shouldWalk) {
        lastFullWalkAt = now;
        maskSettingsDialogIdentity(false);
      }
      return;
    }
    const now = Date.now();
    lastDomPassAt = now;
    const shouldWalk = forceFullWalk || now - lastFullWalkAt >= FULL_WALK_INTERVAL_MS;
    if (shouldWalk) lastFullWalkAt = now;

    removeLegacyPanels();
    if (shouldWalk || document.documentElement.classList.contains("agy-custom-theme-active")) {
      syncThemeClass();
    }
    tagThemeSurfaces(forceFullWalk);
    if (isModEnabled("onboardingBypass")) {
      suppressIntrusivePopups();
      onboardingGuard.recoverIfStuck();
    }
    if (shouldWalk || pendingStickerScan) {
      pendingStickerScan = false;
      scanStickers();
    }
    ensureSidebarProfileBar(shouldWalk);
    if (isModEnabled("browserTabBar") && window.__agyTabStrip) {
      const tsState = window.__agyTabStrip.getState?.();
      if (tsState?.tabBarEnabled !== false && document.body) {
        const existingBar = document.getElementById("agy-browser-tabstrip");
        const barMissingOrStale =
          !existingBar ||
          !existingBar.isConnected ||
          existingBar.hidden ||
          (existingBar.childElementCount ?? existingBar.children?.length ?? 0) === 0 ||
          document.documentElement?.dataset?.agyTabbarEnabled !== "1";
        if (barMissingOrStale) {
          if (!tabStripAndMmBound) {
            initMultiMonitorAndTabStrip();
          } else {
            window.__agyTabStrip.mount?.();
            window.__agyTabStrip.refresh?.();
          }
        }
      }
    }
    maskSettingsDialogIdentity(shouldWalk);

    const sidebarProfileBar = document.getElementById(SIDEBAR_PROFILE_BAR_ID);
    const hasSidebarBar = Boolean(sidebarProfileBar && sidebarProfileBar.isConnected);
    if (currentAnchor && currentAnchor.id === SIDEBAR_PROFILE_BAR_ID) {
      if (!document.contains(currentAnchor)) {
        currentAnchor = null;
        closeMenu();
      }
    } else if (!currentAnchor || !document.contains(currentAnchor)) {
      // Skip expensive full-body native account scan once the sidebar profile bar is mounted
      // (settings dialogs are masked separately by maskSettingsDialogIdentity).
      if (shouldWalk && !hasSidebarBar) {
        const anchor = findNativeAccountAnchor(latestStatus);
        if (anchor) {
          decorateAnchor(anchor);
        } else if (currentAnchor) {
          currentAnchor = null;
          closeMenu();
        }
      }
    } else {
      decorateAnchor(currentAnchor);
    }
    const legacySidebarBrowser = document.getElementById("agy-sidebar-browser-btn");
    if (legacySidebarBrowser) legacySidebarBrowser.remove();
    maskNativeGreetings(shouldWalk);
    ensureSettingsAccountsTab(shouldWalk);
    maybeOpenWelcomeSetupModal();
    collabSync.reposition();
    enhanceOpenModelDropdown();
    ensureRightSidebarUsageUi();
    enhanceOpenUsagePopup();
    if (!accountsTabActive && !modsTabActive && !mmTabActive) {
      const nowMs = Date.now();
      if (nowMs - lastAutoRecoverScanAt >= 1500) {
        lastAutoRecoverScanAt = nowMs;
        autoRecoverGenerationErrors();
      }
    }
    debugErrorInspector?.scan?.();
    if (document.querySelector(`${SLASH_MENU_CONTAINER_SELECTOR}, ${SLASH_MENU_EXPLICIT_ITEM_SELECTOR}`)) {
      enhanceBluntRotationSlashItems(document);
    }
    syncComposerModelTriggerLabel();
  }

  const autoRetryHistoryByConv = new Map();
  const AUTO_RETRY_MAX_PER_WINDOW = 3;
  const AUTO_RETRY_WINDOW_MS = 5 * 60 * 1000;
  const AUTO_RETRY_ERR_RE =
    /A response attempt was discarded due to a generation error|Output retries exhausted|agent executor error|agent server.*(?:fail|lost|disconnect|unavailable|error)|lost connection|connection (?:lost|failed|closed|reset)|connect-websocket|timed out after \d+ms|language server/i;
  const AUTO_RETRY_SKIP_ANCESTOR_SELECTOR = '.prose, .markdown, article, [data-testid*="message"]';
  const AUTO_RETRY_NESTED_CONTENT_SELECTOR = ".prose, .markdown, article";

  let lastAutoRecoverScanAt = 0;
  function autoRecoverGenerationErrors() {
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
    const buttons = document.querySelectorAll("button");
    if (!buttons || buttons.length === 0) return;
    const retryButtons = [];
    for (const btn of buttons) {
      if (!btn || btn.disabled || btn.hidden) continue;
      const label = String(btn.textContent || "").trim();
      if (!/^(?:retry|reconnect)$/i.test(label)) continue;
      if (typeof btn.closest === "function" && btn.closest(AUTO_RETRY_SKIP_ANCESTOR_SELECTOR)) continue;
      if (
        typeof btn.closest === "function" &&
        btn.closest(`#${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}, #${MM_VIEW_ID}, [role='dialog']`)
      ) {
        continue;
      }
      retryButtons.push(btn);
    }
    if (retryButtons.length === 0) return;

    const convKey = (typeof getActiveConversationId === "function" ? getActiveConversationId() : "") || "__global__";
    const now = Date.now();
    const recent = (autoRetryHistoryByConv.get(convKey) || []).filter((ts) => now - ts < AUTO_RETRY_WINDOW_MS);

    for (const btn of retryButtons) {
      let container = null;
      let cur = btn.parentElement;
      for (let depth = 0; depth < 4 && cur; depth += 1) {
        if (typeof cur.querySelector === "function" && cur.querySelector(AUTO_RETRY_NESTED_CONTENT_SELECTOR)) {
          break;
        }
        const text = String(cur.textContent || "");
        if (text.length > 10 && text.length < 500 && AUTO_RETRY_ERR_RE.test(text)) {
          container = cur;
          break;
        }
        cur = cur.parentElement;
      }
      if (!container) continue;
      if (container.dataset?.agyAutoRetried === "1" || container.dataset?.agyAutoRetried === "cap") continue;
      if (recent.length >= AUTO_RETRY_MAX_PER_WINDOW) {
        if (container.dataset) container.dataset.agyAutoRetried = "cap";
        autoRetryHistoryByConv.set(convKey, recent);
        return;
      }
      recent.push(now);
      autoRetryHistoryByConv.set(convKey, recent);
      if (container.dataset) container.dataset.agyAutoRetried = "1";
      setTimeout(() => {
        if (btn.isConnected && !btn.disabled) {
          btn.click();
        }
      }, 1200);
    }
  }

  // ---- Live Error & Intermittent Retry Debug Inspector ----
  const DEBUG_ERROR_BAR_ATTR = "data-agy-debug-bar";
  const DEBUG_ERROR_POLL_MS = 3000;
  const DEBUG_ERROR_FETCH_THROTTLE_MS = 1500;
  const DEBUG_ERROR_COPY_STALE_MS = 2000;
  const DEBUG_ERROR_COPY_RESET_MS = 1800;
  const DEBUG_ERROR_SUBAGENT_UUID_RE =
    /(?:^|[?&])(?:tab=subagent_convo__|subagent=)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[&#]|$)/i;
  const DEBUG_ERROR_SUBAGENT_ATTR_RE =
    /subagent_convo__([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const DEBUG_ERROR_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  function resolveDebugConversationId(anchorEl = null) {
    try {
      let cur = anchorEl;
      for (let depth = 0; cur && depth < 12; depth += 1) {
        if (typeof cur.getAttribute === "function") {
          for (const attr of ["data-subagent-id", "data-subagent-conversation-id"]) {
            const val = cur.getAttribute(attr);
            if (val) {
              const m = String(val).match(DEBUG_ERROR_UUID_RE);
              if (m) return m[0].toLowerCase();
            }
          }
          for (const attr of [
            "data-tab-id",
            "data-conv-id",
            "data-conversation-id",
            "data-cascade-id",
            "data-thread-id",
            "data-testid",
            "id",
          ]) {
            const val = attr === "id" ? cur.id : cur.getAttribute(attr);
            if (val) {
              const m = String(val).match(DEBUG_ERROR_SUBAGENT_ATTR_RE);
              if (m) return m[1].toLowerCase();
            }
          }
        }
        cur = cur.parentElement;
      }
      const loc = typeof window !== "undefined" ? window.location : null;
      if (loc) {
        const searchRaw = String(loc.search || "");
        if (searchRaw) {
          let decodedSearch = searchRaw;
          if (typeof decodeURIComponent === "function") {
            try {
              decodedSearch = decodeURIComponent(searchRaw);
            } catch {}
          }
          const sm = decodedSearch.match(DEBUG_ERROR_SUBAGENT_UUID_RE);
          if (sm) return sm[1].toLowerCase();
        }
        const hashRaw = String(loc.hash || "");
        if (hashRaw) {
          const hm = hashRaw.match(DEBUG_ERROR_SUBAGENT_ATTR_RE);
          if (hm) return hm[1].toLowerCase();
        }
      }
    } catch {}
    if (typeof getActiveConversationId === "function") {
      try {
        return getActiveConversationId(anchorEl) || "";
      } catch {}
    }
    return "";
  }
  const DEBUG_ERROR_SKIP_ANCESTOR_SELECTOR =
    '.prose, .markdown, article, pre, code, textarea, input, select, [contenteditable="true"], [data-agy-debug-bar="1"], [data-testid*="message" i], [data-testid*="user-message" i], [data-testid="conversation-row-sidebar"], [data-testid="conversation-row-history"], [role="dialog"], [role="navigation"], #agy-account-menu, #agy-browser-tabstrip, #agy-settings-accounts-view, #agy-settings-mods-view, #agy-settings-multimonitor-view, #agy-setup-modal, #agy-add-account-modal';
  const DEBUG_ERROR_NESTED_CONTENT_SELECTOR = ".prose, .markdown, article";
  const DEBUG_ERROR_RETRY_PATTERNS = [
    /\bmodel\s+unavailable\b[^\n]{0,120}\bretrying\b/i,
    /\bretrying\s+in\s+\d+(?:\.\d+)?\s*(?:ms|s|sec|secs|seconds|m|min)?\b/i,
    /\battempt\s+\d+\s*\/\s*\d+\b/i,
    /\bintermittent\b[^\n]{0,80}\bretry/i,
  ];
  const DEBUG_ERROR_BANNER_PATTERNS = [
    /\bagent\s+terminated\b/i,
    /\bagent\s+crashed\b/i,
    /\bsomething\s+went\s+wrong\b/i,
    /(?:^|[\s([{-])error\s*:\s*\S+/i,
    /\bHTTP\s+[45]\d{2}\b/i,
    /\bA response attempt was discarded due to a generation error\b/i,
    /\bOutput retries exhausted\b/i,
    /\bagent\s+executor\s+error\b/i,
  ];
  const DEBUG_SECRET_KEY_RE =
    /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-goog-api-key|x-auth-token|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|session[_-]?token|session[_-]?key|client[_-]?secret|private[_-]?key|secret|password|passwd|bearer|credential|credentials|oauth[_-]?token|csrf[_-]?token)$/i;

  function classifyDebugErrorSurfaceText(rawText) {
    const text = String(rawText || "").replace(/\s+/g, " ").trim();
    if (text.length < 4 || text.length > 500) {
      return { matched: false, kind: null, text: "", attempt: null };
    }
    for (let i = 0; i < DEBUG_ERROR_RETRY_PATTERNS.length; i += 1) {
      if (DEBUG_ERROR_RETRY_PATTERNS[i].test(text)) {
        const attemptMatch = text.match(/\battempt\s+(\d+\s*\/\s*\d+)\b/i);
        return {
          matched: true,
          kind: "retry",
          text,
          attempt: attemptMatch ? attemptMatch[1].replace(/\s+/g, "") : null,
        };
      }
    }
    for (let i = 0; i < DEBUG_ERROR_BANNER_PATTERNS.length; i += 1) {
      if (DEBUG_ERROR_BANNER_PATTERNS[i].test(text)) {
        return { matched: true, kind: "error", text, attempt: null };
      }
    }
    return { matched: false, kind: null, text: "", attempt: null };
  }

  function redactDebugSecretsInString(raw) {
    let s = String(raw ?? "");
    if (!s) return "";
    s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]");
    s = s.replace(/((?:^|[\r\n])\s*(?:Authorization|Proxy-Authorization|Cookie|Set-Cookie|X-Api-Key|X-Goog-Api-Key)\s*:\s*)([^\r\n]+)/gi, "$1[REDACTED]");
    s = s.replace(/\b(?:sk-ant-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|ya29\.[A-Za-z0-9._-]{20,})\b/g, "[REDACTED]");
    s = s.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED]");
    s = s.replace(
      /([?&;,\s]|^)(api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?token|client[_-]?secret|password|passwd|secret|token)=([^&\s;,'"]+)/gi,
      "$1$2=[REDACTED]"
    );
    return s;
  }

  function redactDebugSecrets(value, seen = new WeakSet()) {
    if (value === null || value === undefined) return value;
    if (typeof value === "string") return redactDebugSecretsInString(value);
    if (typeof value !== "object") return value;
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    if (Array.isArray(value)) {
      return value.map((item) => redactDebugSecrets(item, seen));
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (DEBUG_SECRET_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactDebugSecrets(v, seen);
      }
    }
    return out;
  }

  function formatDebugErrorSummary(event) {
    if (!event || typeof event !== "object") return "";
    const parts = [];
    const statusNum = Number(event.statusCode || 0);
    const codeStr = typeof event.code === "string" ? event.code.trim() : "";
    if (Number.isFinite(statusNum) && statusNum > 0) {
      parts.push(
        codeStr && codeStr !== String(statusNum)
          ? `HTTP ${statusNum} (${redactDebugSecretsInString(codeStr)})`
          : `HTTP ${statusNum}`
      );
    } else if (codeStr) {
      parts.push(redactDebugSecretsInString(codeStr));
    }

    const providerStr = String(event.provider || event.backend || "").trim();
    const modelStr = String(event.model || "").trim();
    if (providerStr && modelStr) {
      const lowerModel = modelStr.toLowerCase();
      const lowerProv = providerStr.toLowerCase();
      if (lowerModel.startsWith(`${lowerProv}/`) || lowerModel.startsWith(`${lowerProv}:`)) {
        parts.push(modelStr);
      } else {
        parts.push(`${providerStr}/${modelStr}`);
      }
    } else if (modelStr) {
      parts.push(modelStr);
    } else if (providerStr) {
      parts.push(providerStr);
    }

    const accountStr = String(event.account || "").trim();
    if (accountStr) {
      parts.push(redactDebugSecretsInString(accountStr));
    }

    const rawDetail = String(event.detail || event.error || "").replace(/\s+/g, " ").trim();
    if (rawDetail) {
      const cleanDetail = redactDebugSecretsInString(rawDetail);
      parts.push(cleanDetail.length > 160 ? `${cleanDetail.slice(0, 157)}...` : cleanDetail);
    }
    if (event.diag && typeof event.diag === "object") {
      const d = event.diag;
      const diagBits = [];
      if (d.stage && !rawDetail.includes(`stage=${d.stage}`)) diagBits.push(`stage=${d.stage}`);
      if (d.host && !rawDetail.includes(String(d.host))) diagBits.push(`host=${d.host}`);
      if (Number.isFinite(d.elapsedMs) && !rawDetail.includes(`${d.elapsedMs}ms`)) diagBits.push(`elapsed=${d.elapsedMs}ms`);
      if (Number.isFinite(d.connectTimeoutMs) && d.stage === "connect" && !rawDetail.includes(`${d.connectTimeoutMs}ms`)) {
        diagBits.push(`connectLimit=${d.connectTimeoutMs}ms`);
      }
      if (Number.isFinite(d.timeoutMs) && !rawDetail.includes(`${d.timeoutMs}ms`)) {
        diagBits.push(`limit=${d.timeoutMs}ms`);
      }
      if (diagBits.length > 0) {
        parts.push(redactDebugSecretsInString(diagBits.join(" ")));
      }
    }
    return parts.join(" \u00b7 ");
  }

  function formatDebugEventTime(at) {
    if (!at) return "";
    try {
      const d = typeof at === "number" ? new Date(at) : new Date(String(at));
      if (Number.isNaN(d.getTime())) return String(at);
      const hh = String(d.getHours()).padStart(2, "0");
      const mm = String(d.getMinutes()).padStart(2, "0");
      const ss = String(d.getSeconds()).padStart(2, "0");
      return `${hh}:${mm}:${ss}`;
    } catch {
      return String(at);
    }
  }

  function buildDebugCopyPayload({
    surface = null,
    events = [],
    conversationId = "",
    scopeFallback = false,
    now = Date.now(),
  } = {}) {
    const list = Array.isArray(events) ? events.filter((ev) => ev && typeof ev === "object") : [];
    const latest = list.length > 0 ? list[0] : null;
    const convId = String(conversationId || latest?.conversationId || "").trim();
    const trajId = String(latest?.trajectoryId || "").trim();
    const payload = {
      capturedAt: new Date(now).toISOString(),
      conversationId: convId,
      trajectoryId: trajId,
      ...(scopeFallback ? { scopeFallback: true } : {}),
      surface: surface
        ? {
            kind: surface.kind || "error",
            text: surface.text || "",
            attempt: surface.attempt || null,
          }
        : null,
      summary: latest ? formatDebugErrorSummary(latest) : "",
      latest: latest
        ? {
            id: latest.id ?? null,
            at: latest.at ?? null,
            conversationId: latest.conversationId ?? "",
            trajectoryId: latest.trajectoryId ?? "",
            provider: latest.provider ?? "",
            backend: latest.backend ?? "",
            model: latest.model ?? "",
            account: latest.account ?? "",
            statusCode: latest.statusCode ?? null,
            code: latest.code ?? "",
            error: latest.error ?? "",
            detail: latest.detail ?? "",
            phase: latest.phase ?? "",
            attempt: latest.attempt ?? null,
            retryable: Boolean(latest.retryable),
            diag: latest.diag ?? null,
          }
        : null,
      recentAttempts: list.slice(0, 15).map((ev) => ({
        id: ev.id ?? null,
        at: ev.at ?? null,
        phase: ev.phase ?? "",
        attempt: ev.attempt ?? null,
        statusCode: ev.statusCode ?? null,
        code: ev.code ?? "",
        provider: ev.provider ?? "",
        backend: ev.backend ?? "",
        model: ev.model ?? "",
        account: ev.account ?? "",
        retryable: Boolean(ev.retryable),
        error: ev.error ?? "",
        detail: ev.detail ?? "",
        diag: ev.diag ?? null,
      })),
    };
    return redactDebugSecrets(payload);
  }

  function formatDebugCopyText(options) {
    return JSON.stringify(buildDebugCopyPayload(options), null, 2);
  }

  async function copyDebugTextToClipboard(text) {
    const clean = String(text || "");
    if (!clean) return false;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(clean);
        return true;
      }
    } catch {}
    try {
      if (typeof document !== "undefined" && document.body) {
        const ta = document.createElement("textarea");
        ta.value = clean;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        ta.style.pointerEvents = "none";
        document.body.appendChild(ta);
        ta.select();
        const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
        ta.remove();
        return Boolean(ok);
      }
    } catch {}
    return false;
  }

  function initDebugErrorInspector() {
    let cachedEvents = [];
    let lastFetchAt = 0;
    let lastFetchConvId = "";
    let lastScopeFallback = false;
    let fetchInFlight = null;
    let fetchSeq = 0;
    let fetchError = "";
    let pollTimer = null;
    let targetSeq = 0;
    const expandedTargetIds = new Set();
    const activeEntries = new Map();

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const ensurePolling = (hasRetrySurface) => {
      if (activeEntries.size === 0 || !hasRetrySurface) {
        stopPolling();
        return;
      }
      if (pollTimer) return;
      pollTimer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        if (activeEntries.size === 0) {
          stopPolling();
          return;
        }
        void fetchDebugErrors({ force: true });
      }, DEBUG_ERROR_POLL_MS);
    };

    const renderBar = (entry) => {
      if (!entry || !entry.bar || !entry.bar.isConnected) return;
      const { bar, targetId, surface } = entry;
      bar.setAttribute("data-agy-debug-kind", surface.kind || "error");

      const latest = cachedEvents.length > 0 ? cachedEvents[0] : null;
      if (!latest && !fetchError) {
        bar.hidden = true;
        if (bar.style) bar.style.display = "none";
        return;
      }
      bar.hidden = false;
      if (bar.style) bar.style.display = "";
      const rawSummaryText = latest
        ? formatDebugErrorSummary(latest)
        : `Debug proxy unavailable (${fetchError})`;
      const fallbackConvShort =
        lastScopeFallback && latest
          ? String(latest.conversationId || latest.trajectoryId || "").trim().slice(0, 8)
          : "";
      const summaryText =
        fallbackConvShort && latest
          ? `[other conv ${fallbackConvShort}] ${rawSummaryText}`
          : rawSummaryText;

      const badgeText = lastScopeFallback && latest ? "OTHER CONV" : surface.kind === "retry" ? "RETRY" : "UPSTREAM";
      const isExpanded = expandedTargetIds.has(targetId);

      let row = bar.querySelector(".agy-debug-bar-row");
      let badgeEl = bar.querySelector(".agy-debug-badge");
      let summaryEl = bar.querySelector(".agy-debug-summary");
      let copyBtn = bar.querySelector('[data-agy-debug-action="copy"]');
      let detailsBtn = bar.querySelector('[data-agy-debug-action="details"]');
      let clearBtn = bar.querySelector('[data-agy-debug-action="clear"]');
      let detailsEl = bar.querySelector(".agy-debug-details");

      if (!row || !badgeEl || !summaryEl || !copyBtn || !detailsBtn || !clearBtn || !detailsEl) {
        bar.textContent = "";
        row = document.createElement("div");
        row.className = "agy-debug-bar-row";

        badgeEl = document.createElement("span");
        badgeEl.className = "agy-debug-badge";
        row.appendChild(badgeEl);

        summaryEl = document.createElement("span");
        summaryEl.className = "agy-debug-summary";
        row.appendChild(summaryEl);

        const actions = document.createElement("div");
        actions.className = "agy-debug-actions";

        copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "agy-debug-btn";
        copyBtn.setAttribute("data-agy-debug-action", "copy");
        copyBtn.textContent = "Copy Debug Info";
        copyBtn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const convId = resolveDebugConversationId(entry.target);
          const cacheAge = Date.now() - lastFetchAt;
          if (cachedEvents.length === 0 || cacheAge > DEBUG_ERROR_COPY_STALE_MS || convId !== lastFetchConvId) {
            await fetchDebugErrors({ force: true, anchorEl: entry.target });
          }
          const text = formatDebugCopyText({
            surface: entry.surface,
            events: cachedEvents,
            conversationId: convId,
            scopeFallback: lastScopeFallback,
          });
          const copied = await copyDebugTextToClipboard(text);
          if (entry.copyResetTimer) clearTimeout(entry.copyResetTimer);
          copyBtn.textContent = copied ? "Copied!" : "Copy failed";
          copyBtn.classList.toggle("is-copied", copied);
          entry.copyResetTimer = setTimeout(() => {
            entry.copyResetTimer = null;
            if (copyBtn.isConnected) {
              copyBtn.textContent = "Copy Debug Info";
              copyBtn.classList.remove("is-copied");
            }
          }, DEBUG_ERROR_COPY_RESET_MS);
        });
        actions.appendChild(copyBtn);

        detailsBtn = document.createElement("button");
        detailsBtn.type = "button";
        detailsBtn.className = "agy-debug-btn";
        detailsBtn.setAttribute("data-agy-debug-action", "details");
        detailsBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (expandedTargetIds.has(targetId)) {
            expandedTargetIds.delete(targetId);
          } else {
            expandedTargetIds.add(targetId);
            void fetchDebugErrors({ force: true });
          }
          renderBar(entry);
        });
        actions.appendChild(detailsBtn);

        clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "agy-debug-btn agy-debug-btn-clear";
        clearBtn.setAttribute("data-agy-debug-action", "clear");
        clearBtn.textContent = "Clear";
        clearBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          void clearDebugErrors();
        });
        actions.appendChild(clearBtn);

        row.appendChild(actions);
        bar.appendChild(row);

        detailsEl = document.createElement("div");
        detailsEl.className = "agy-debug-details";
        bar.appendChild(detailsEl);
      }

      badgeEl.textContent = badgeText;
      summaryEl.textContent = summaryText;
      summaryEl.title = summaryText;
      const countLabel = cachedEvents.length > 0 ? ` (${cachedEvents.length})` : "";
      detailsBtn.textContent = isExpanded ? `Hide Details${countLabel}` : `Details${countLabel}`;
      detailsBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
      clearBtn.disabled = cachedEvents.length === 0;

      detailsEl.hidden = !isExpanded;
      if (isExpanded) {
        detailsEl.textContent = "";
        if (cachedEvents.length === 0) {
          const emptyEl = document.createElement("div");
          emptyEl.className = "agy-debug-empty";
          emptyEl.textContent = fetchError
            ? `Unable to reach debug error log: ${fetchError}`
            : "No recent upstream errors or retry attempts recorded.";
          detailsEl.appendChild(emptyEl);
        } else {
          for (let i = 0; i < cachedEvents.length; i += 1) {
            const evItem = cachedEvents[i];
            const rowEl = document.createElement("div");
            rowEl.className = "agy-debug-event";

            const metaEl = document.createElement("div");
            metaEl.className = "agy-debug-event-meta";

            const timeEl = document.createElement("span");
            timeEl.className = "agy-debug-event-time";
            timeEl.textContent = formatDebugEventTime(evItem.at);
            metaEl.appendChild(timeEl);

            if (evItem.phase || evItem.attempt !== null && evItem.attempt !== undefined) {
              const phasePill = document.createElement("span");
              phasePill.className = "agy-debug-event-pill";
              const phaseParts = [];
              if (evItem.phase) phaseParts.push(String(evItem.phase));
              if (evItem.attempt !== null && evItem.attempt !== undefined && evItem.attempt !== "") {
                phaseParts.push(`#${evItem.attempt}`);
              }
              phasePill.textContent = phaseParts.join(" ");
              metaEl.appendChild(phasePill);
            }

            if (evItem.statusCode || evItem.code) {
              const statusEl = document.createElement("span");
              statusEl.className = "agy-debug-event-status";
              statusEl.textContent = evItem.statusCode ? `HTTP ${evItem.statusCode}` : String(evItem.code);
              metaEl.appendChild(statusEl);
            }

            const targetModel = [evItem.provider || evItem.backend, evItem.model].filter(Boolean).join("/");
            if (targetModel) {
              const modelEl = document.createElement("span");
              modelEl.className = "agy-debug-event-model";
              modelEl.textContent = targetModel;
              metaEl.appendChild(modelEl);
            }

            if (evItem.account) {
              const acctEl = document.createElement("span");
              acctEl.className = "agy-debug-event-account";
              acctEl.textContent = redactDebugSecretsInString(evItem.account);
              metaEl.appendChild(acctEl);
            }

            rowEl.appendChild(metaEl);

            const msgText = redactDebugSecretsInString(evItem.detail || evItem.error || "");
            if (msgText) {
              const msgEl = document.createElement("div");
              msgEl.className = "agy-debug-event-msg";
              msgEl.textContent = msgText;
              rowEl.appendChild(msgEl);
            }

            if (evItem.diag && typeof evItem.diag === "object" && Object.keys(evItem.diag).length > 0) {
              const diagEl = document.createElement("div");
              diagEl.className = "agy-debug-diag";
              try {
                diagEl.textContent = JSON.stringify(redactDebugSecrets(evItem.diag));
              } catch {}
              if (diagEl.textContent) rowEl.appendChild(diagEl);
            }

            detailsEl.appendChild(rowEl);
          }
        }
      }
    };

    const renderAllBars = () => {
      for (const entry of activeEntries.values()) {
        renderBar(entry);
      }
    };

    const fetchDebugErrors = async ({ force = false, anchorEl = null } = {}) => {
      const targetAnchor = anchorEl || activeEntries.keys().next().value || null;
      const convId = resolveDebugConversationId(targetAnchor);
      const now = Date.now();
      if (!force && fetchInFlight) return fetchInFlight;
      if (!force && convId === lastFetchConvId && now - lastFetchAt < DEBUG_ERROR_FETCH_THROTTLE_MS) {
        return cachedEvents;
      }
      lastFetchAt = now;
      lastFetchConvId = convId;
      const mySeq = ++fetchSeq;

      const fetchDebugErrorsApi = async (suffix, fetchOpts) => {
        try {
          return await personaApiFetch(`/_agy/persona/debug-errors${suffix}`, fetchOpts);
        } catch {
          return await personaApiFetch(`/_agy/debug-errors${suffix}`, fetchOpts);
        }
      };

      const run = (async () => {
        try {
          const qs = convId ? `?limit=25&conversationId=${encodeURIComponent(convId)}` : "?limit=25";
          let data = await fetchDebugErrorsApi(qs);
          let events = Array.isArray(data?.events) ? data.events : [];
          let usedScopeFallback = false;
          if (events.length === 0 && convId) {
            const globalData = await fetchDebugErrorsApi("?limit=25");
            if (Array.isArray(globalData?.events)) {
              const fallbackNow = Date.now();
              const maxFallbackAgeMs = 60_000;
              const scopedOther = globalData.events.filter((ev) => {
                if (!ev || typeof ev !== "object") return false;
                if (!String(ev.conversationId || ev.trajectoryId || "").trim()) return false;
                const ts = typeof ev.at === "number" ? ev.at : Date.parse(String(ev.at || ""));
                if (!Number.isFinite(ts)) return false;
                const ageMs = fallbackNow - ts;
                return ageMs >= -5000 && ageMs <= maxFallbackAgeMs;
              });
              events = scopedOther;
              if (events.length > 0) {
                usedScopeFallback = true;
              }
            }
          }
          if (mySeq === fetchSeq) {
            cachedEvents = events;
            lastScopeFallback = usedScopeFallback;
            lastFetchAt = Date.now();
            fetchError = "";
          }
        } catch (err) {
          if (mySeq === fetchSeq) {
            fetchError = err && typeof err.message === "string" ? err.message : "unreachable";
          }
        } finally {
          if (mySeq === fetchSeq) {
            fetchInFlight = null;
          }
          renderAllBars();
        }
        return cachedEvents;
      })();
      fetchInFlight = run;
      return run;
    };

    const clearDebugErrors = async () => {
      try {
        try {
          await personaApiFetch("/_agy/persona/debug-errors", { method: "POST", body: { action: "clear" } });
        } catch {
          await personaApiFetch("/_agy/debug-errors", { method: "POST", body: { action: "clear" } });
        }
        cachedEvents = [];
        lastScopeFallback = false;
        fetchError = "";
      } catch (err) {
        fetchError = err && typeof err.message === "string" ? err.message : "clear failed";
      }
      renderAllBars();
    };

    const resolveBannerAnchor = (leafEl) => {
      let anchor = leafEl;
      let cur = leafEl.parentElement;
      for (let depth = 0; depth < 4 && cur; depth += 1) {
        const tag = cur.tagName;
        if (!tag || tag === "BODY" || tag === "HTML" || tag === "MAIN" || cur.id === "root") break;
        if (cur.matches?.(DEBUG_ERROR_SKIP_ANCESTOR_SELECTOR)) break;
        if (cur.querySelector?.(DEBUG_ERROR_NESTED_CONTENT_SELECTOR)) break;
        const txt = String(cur.textContent || "").replace(/\s+/g, " ").trim();
        if (txt.length > 480) break;
        const role = cur.getAttribute?.("role");
        const hasActionBtn = Boolean(cur.querySelector?.("button"));
        if (role === "alert" || role === "status" || hasActionBtn || anchor.tagName === "SPAN") {
          anchor = cur;
        }
        cur = cur.parentElement;
      }
      return anchor;
    };

    const findErrorSurfaces = () => {
      if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return [];
      const candidates = document.querySelectorAll('div, p, span, section, aside, [role="alert"], [role="status"]');
      if (!candidates || candidates.length === 0) return [];
      const rawMatches = [];
      const matchSet = new Set();
      const NATIVE_ERROR_CARD_RE =
        /\bagent\s+terminated\b|\bagent\s+crashed\b|\bsomething\s+went\s+wrong\b|\bA response attempt was discarded due to a generation error\b|\bOutput retries exhausted\b/i;
      for (let i = 0; i < candidates.length; i += 1) {
        const el = candidates[i];
        if (!el || el.hidden || el.getAttribute?.("aria-hidden") === "true") continue;
        if (el.closest?.(DEBUG_ERROR_SKIP_ANCESTOR_SELECTOR)) continue;
        if (el.querySelector?.(DEBUG_ERROR_NESTED_CONTENT_SELECTOR)) continue;
        const txt = el.textContent;
        if (!txt || txt.length < 4 || txt.length > 500) continue;
        const classified = classifyDebugErrorSurfaceText(txt);
        if (!classified.matched) continue;
        const role = String(el.getAttribute?.("role") || "").toLowerCase();
        const testId = String(el.getAttribute?.("data-testid") || "");
        const hasAlertRole = role === "alert" || role === "status" || /(?:error|retry|banner|alert)/i.test(testId);
        if (!hasAlertRole && classified.kind !== "retry" && !NATIVE_ERROR_CARD_RE.test(classified.text)) {
          continue;
        }
        rawMatches.push({ el, classified });
        matchSet.add(el);
      }
      if (rawMatches.length === 0) return [];

      // Keep only leaf matches so we do not attach duplicate bars to ancestors.
      const leafMatches = rawMatches.filter(({ el }) => {
        for (const other of matchSet) {
          if (other !== el && el.contains(other)) return false;
        }
        return true;
      });

      const anchors = [];
      const seenAnchors = new Set();
      for (const { el, classified } of leafMatches) {
        const anchor = resolveBannerAnchor(el);
        if (!anchor || !anchor.parentNode) continue;
        if (seenAnchors.has(anchor)) continue;
        let overlaps = false;
        for (const existing of seenAnchors) {
          if (existing.contains(anchor) || anchor.contains(existing)) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;
        seenAnchors.add(anchor);
        anchors.push({ target: anchor, surface: classified });
      }
      return anchors;
    };

    const resolveComposerDock = (anchorEl) => {
      const findCardInComposer = (comp) => {
        if (!comp || typeof comp.querySelector !== "function") return null;
        const card = comp.querySelector(".surface-composer-card");
        return card ? { composerEl: comp, cardEl: card } : null;
      };
      let cur = anchorEl;
      for (let depth = 0; depth < 20 && cur; depth += 1) {
        if (cur === document.body || cur === document.documentElement) break;
        if (typeof cur.querySelectorAll === "function") {
          const comps = cur.querySelectorAll(".surface-composer");
          if (comps && comps.length === 1) {
            const docked = findCardInComposer(comps[0]);
            if (docked) return docked;
          }
        } else if (typeof cur.querySelector === "function") {
          const docked = findCardInComposer(cur.querySelector(".surface-composer"));
          if (docked) return docked;
        }
        cur = cur.parentElement;
      }
      if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
        const all = Array.from(document.querySelectorAll(".surface-composer") || []);
        if (all.length === 1) {
          return findCardInComposer(all[0]);
        }
        if (all.length > 1 && typeof anchorEl?.getBoundingClientRect === "function") {
          const aRect = anchorEl.getBoundingClientRect();
          const aCenterX = aRect.left + aRect.width / 2;
          let best = null;
          let bestScore = Infinity;
          for (const comp of all) {
            const docked = findCardInComposer(comp);
            if (!docked || typeof comp.getBoundingClientRect !== "function") continue;
            const cRect = comp.getBoundingClientRect();
            const overlapX = Math.min(aRect.right, cRect.right) - Math.max(aRect.left, cRect.left);
            const cCenterX = cRect.left + cRect.width / 2;
            const dx = Math.abs(aCenterX - cCenterX);
            const score = overlapX > 0 ? dx - 10000 : dx;
            if (score < bestScore) {
              bestScore = score;
              best = docked;
            }
          }
          if (best) return best;
        }
      }
      return null;
    };

    const scan = () => {
      if (typeof document === "undefined" || document.hidden) return;
      const found = findErrorSurfaces();
      const surfacePriority = (s) => (s?.kind === "retry" ? 1 : 2);
      const grouped = new Map();
      for (const { target, surface } of found) {
        const dock = resolveComposerDock(target);
        const key = dock ? dock.composerEl : target;
        const prev = grouped.get(key);
        if (!prev || surfacePriority(surface) >= surfacePriority(prev.surface)) {
          grouped.set(key, { key, anchorEl: target, dock, surface });
        }
      }

      // Remove bars whose dock/target disconnected or no longer matches an error/retry banner.
      for (const [key, entry] of Array.from(activeEntries.entries())) {
        if (!key.isConnected || !grouped.has(key)) {
          if (entry.copyResetTimer) clearTimeout(entry.copyResetTimer);
          if (entry.bar && entry.bar.isConnected) entry.bar.remove();
          expandedTargetIds.delete(entry.targetId);
          activeEntries.delete(key);
        }
      }

      if (grouped.size === 0) {
        stopPolling();
        return;
      }

      let hasRetrySurface = false;
      let addedNew = false;
      let surfaceTextChanged = false;
      let firstAnchorEl = null;
      for (const { key, anchorEl, dock, surface } of grouped.values()) {
        if (!firstAnchorEl) firstAnchorEl = anchorEl;
        if (surface.kind === "retry") hasRetrySurface = true;
        let entry = activeEntries.get(key);
        if (!entry || !entry.bar || !entry.bar.isConnected) {
          const targetId = entry?.targetId || `agy-dbg-${++targetSeq}`;
          const bar = document.createElement("div");
          bar.className = "agy-debug-bar";
          bar.setAttribute(DEBUG_ERROR_BAR_ATTR, "1");
          bar.setAttribute("data-agy-debug-target-id", targetId);
          bar.setAttribute("role", "region");
          bar.setAttribute("aria-label", "Upstream error debug info");
          if (dock) {
            bar.setAttribute("data-agy-debug-docked", "composer");
            dock.composerEl.insertBefore(bar, dock.cardEl);
          } else if (anchorEl.parentNode) {
            anchorEl.parentNode.insertBefore(bar, anchorEl.nextSibling);
          }
          entry = { target: anchorEl, anchorEl, dock, targetId, bar, surface, copyResetTimer: null };
          activeEntries.set(key, entry);
          addedNew = true;
        } else {
          if (
            entry.surface?.text !== surface.text ||
            entry.surface?.kind !== surface.kind ||
            entry.surface?.attempt !== surface.attempt
          ) {
            surfaceTextChanged = true;
          }
          entry.target = anchorEl;
          entry.anchorEl = anchorEl;
          entry.dock = dock;
          entry.surface = surface;
        }
        renderBar(entry);
      }

      if (addedNew || surfaceTextChanged || cachedEvents.length === 0) {
        void fetchDebugErrors({ force: addedNew || surfaceTextChanged, anchorEl: firstAnchorEl || null });
      }
      ensurePolling(hasRetrySurface);
    };

    const cleanup = () => {
      stopPolling();
      for (const entry of activeEntries.values()) {
        if (entry.copyResetTimer) clearTimeout(entry.copyResetTimer);
        if (entry.bar && entry.bar.isConnected) entry.bar.remove();
      }
      activeEntries.clear();
      expandedTargetIds.clear();
      if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
        const leftovers = document.querySelectorAll(`[${DEBUG_ERROR_BAR_ATTR}="1"]`);
        for (const el of leftovers) el.remove();
      }
    };

    const api = {
      scan,
      fetchDebugErrors,
      clearDebugErrors,
      cleanup,
      getCachedEvents: () => cachedEvents.slice(),
    };
    if (typeof window !== "undefined") {
      window.__agyDebugErrorInspector = api;
    }
    return api;
  }

  const debugErrorInspector = initDebugErrorInspector();

  function scheduleDomScan(urgent = false) {
    if (document.hidden) return;
    if (urgent) urgentPopupScan = true;
    if (scanScheduled) return;
    const elapsed = Date.now() - lastDomPassAt;
    if (!urgentPopupScan && elapsed < DOM_SCAN_THROTTLE_MS) {
      if (!scanThrottleTimer) {
        scanThrottleTimer = setTimeout(() => {
          scanThrottleTimer = null;
          scheduleDomScan();
        }, DOM_SCAN_THROTTLE_MS - elapsed);
      }
      return;
    }
    urgentPopupScan = false;
    scanScheduled = true;
    const run = () => {
      scanScheduled = false;
      idleCallbackId = null;
      rafCallbackId = null;
      idleFallbackTimer = null;
      runDomPass(false);
    };
    if (isModEnabled("instantSettings") && typeof window.requestAnimationFrame === "function") {
      rafCallbackId = window.requestAnimationFrame(run);
    } else if (typeof window.requestIdleCallback === "function") {
      idleCallbackId = window.requestIdleCallback(run, { timeout: 120 });
    } else {
      idleFallbackTimer = setTimeout(run, 16);
    }
  }

  const IGNORED_ANIM_CLASS_RE = /\b(snow|snowflake|flake|particle|confetti)\b/i;

  function isIgnoredMutationNode(node) {
    if (!(node instanceof Element)) return true;
    const tag = node.tagName;
    if (tag === "CANVAS" || tag === "STYLE" || tag === "SCRIPT" || tag === "SVG" || tag === "PATH") {
      return true;
    }
    const id = node.id || "";
    if (
      id === "agy-fx-bg-host" ||
      id === "agy-theme-style" ||
      id === MENU_ID ||
      id === SIDEBAR_PROFILE_BAR_ID ||
      id === ACCOUNTS_VIEW_ID ||
      id === MODS_VIEW_ID ||
      id === APPEARANCE_PANEL_ID ||
      id === MODELS_PERSONA_PANEL_ID ||
      id === MM_VIEW_ID ||
      id === SETUP_MODAL_ID ||
      id === ADD_ACCOUNT_MODAL_ID
    ) {
      return true;
    }
    const tid = node.getAttribute?.("data-testid");
    if (tid === "holiday-snow-overlay" || tid === "holiday-frost-overlay") {
      return true;
    }
    if (
      node.getAttribute?.("data-agy-effort-flyout") === "1" ||
      node.getAttribute?.("data-agy-minimax-usage") === "1" ||
      node.getAttribute?.("data-agy-debug-bar") === "1" ||
      node.hasAttribute?.("data-agy-provider-flyout") ||
      node.hasAttribute?.("data-agy-kali-base-flyout")
    ) {
      return true;
    }
    const cls = typeof node.className === "string" ? node.className : "";
    if (cls && (cls.includes("agy-collab-typing-pill") || IGNORED_ANIM_CLASS_RE.test(cls))) {
      return true;
    }
    if (
      node.closest?.(
        `#agy-fx-bg-host, [data-testid='holiday-snow-overlay'], [data-testid='holiday-frost-overlay'], #${ACCOUNTS_VIEW_ID}, #${APPEARANCE_PANEL_ID}, #${MODS_VIEW_ID}, #${MM_VIEW_ID}, #${ADD_ACCOUNT_BACKDROP_ID}, [data-agy-effort-flyout='1'], [data-agy-provider-flyout], [data-agy-kali-base-flyout], [data-agy-minimax-usage='1'], [data-agy-debug-bar='1'], .agy-collab-typing-pill`
      )
    ) {
      return true;
    }
    if (tag !== "IMG" && node.closest?.(".prose, .markdown")) {
      return true;
    }
    return false;
  }

  function onGlobalPointerDown(ev) {
    const target = ev?.target;
    const hasFlyout = Boolean(
      activeKaliFlyout ||
        activeEffortFlyout ||
        (typeof document.querySelector === "function" && document.querySelector(MODEL_FLYOUT_SELECTOR))
    );
    if (hasFlyout) {
      const insideFlyout = Boolean(target?.closest?.(MODEL_FLYOUT_SELECTOR));
      const insidePicker = Boolean(
        target?.closest?.(MODEL_PICKER_ANCHOR_SELECTOR) ||
          target?.closest?.('[role="listbox"], [role="menu"]')
      );
      if (!insideFlyout && !insidePicker) {
        if (typeof clearModelPickerTimers === "function") clearModelPickerTimers();
        closeAllModelFlyouts();
      }
    }
    if (!menuOpen) return;
    const menu = document.getElementById(MENU_ID);
    if (menu && menu.contains(target)) return;
    if (currentAnchor && currentAnchor.contains(target)) return;
    if (target instanceof Element && target.closest(`#${SIDEBAR_PROFILE_BAR_ID}, .agy-tabstrip-profile`)) {
      return;
    }
    closeMenu();
  }

  function onGlobalKeyDown(ev) {
    if (ev.key === "Escape") {
      if (typeof clearModelPickerTimers === "function") clearModelPickerTimers();
      closeAllModelFlyouts();
      if (menuOpen) closeMenu();
      closeAddAccountModal();
      closeSidebarUsageModal();
      const backdrop = document.getElementById(SETUP_BACKDROP_ID);
      if (backdrop && !backdrop.hidden) {
        setupDismissed = true;
        closeSetupModal();
      }
    }
  }

  const unsubStickerCharData = agyDomBus.subscribeCharacterData(
    (nodes) => {
      if (document.hidden) return;
      for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        if (node && node.nodeType === 3 && node.nodeValue && node.nodeValue.includes("[sticker:")) {
          if (replaceStickerTokensInTextNode(node) === 0) {
            unwrapInlineStickerCodeEl(node.parentElement || node.parentNode);
          }
        }
      }
    },
    { filter: (node) => Boolean(node && node.nodeValue && node.nodeValue.includes("[sticker:")) }
  );

  const unsubMainChildList = agyDomBus.subscribeChildList((addedNodes) => {
    if (document.hidden || !addedNodes || addedNodes.length === 0) return;
    let shouldSchedule = false;
    let isUrgent = false;
    let slashMenuTargets = null;
    const ignoredTargetCache = new Map();
    const isTargetIgnored = (target) => {
      if (ignoredTargetCache.has(target)) return ignoredTargetCache.get(target);
      const ignored = isIgnoredMutationNode(target);
      ignoredTargetCache.set(target, ignored);
      return ignored;
    };
    for (let j = 0; j < addedNodes.length; j += 1) {
      const n = addedNodes[j];
      if (!n) continue;
      if (n.nodeType === 1) {
        if (n.tagName === "IMG") {
          styleSticker(n);
        } else if (n.tagName === "CODE") {
          unwrapInlineStickerCodeEl(n);
        } else if (n.firstElementChild || (n.textContent && n.textContent.includes("[sticker:"))) {
          scanStickersInNode(n);
        }
      } else if (n.nodeType === 3 && n.nodeValue && n.nodeValue.includes("[sticker:")) {
        agyDomBus.enqueue(() => {
          if (n.nodeValue && n.nodeValue.includes("[sticker:")) {
            if (replaceStickerTokensInTextNode(n) === 0) {
              unwrapInlineStickerCodeEl(n.parentElement || n.parentNode);
            }
          }
        });
      }
      if (isTargetIgnored(n)) continue;
      if (n instanceof Element) {
        const targetSlashContainer =
          n.closest?.(SLASH_MENU_CONTAINER_SELECTOR) ||
          (n.matches?.(SLASH_MENU_EXPLICIT_ITEM_SELECTOR) ? n : null);
        if (targetSlashContainer) {
          if (!slashMenuTargets) slashMenuTargets = new Set();
          slashMenuTargets.add(targetSlashContainer);
        } else if (n.firstElementChild && n.querySelector?.(SLASH_MENU_CONTAINER_SELECTOR)) {
          if (!slashMenuTargets) slashMenuTargets = new Set();
          slashMenuTargets.add(n);
        }
        const role = n.getAttribute?.("role");
        if (role === "listbox" || role === "menu" || role === "dialog") {
          isUrgent = true;
        }
      }
      shouldSchedule = true;
    }
    if (slashMenuTargets && slashMenuTargets.size > 0) {
      for (const target of slashMenuTargets) {
        enhanceBluntRotationSlashItems(target);
      }
    }
    if (shouldSchedule && (!scanScheduled && (!scanThrottleTimer || isUrgent))) {
      scheduleDomScan(isUrgent);
    }
  });

  function onFlyoutPointerGuard(ev) {
    const t = ev?.target;
    if (
      t instanceof Element &&
      t.closest(
        '[data-agy-effort-flyout="1"], [data-agy-provider-flyout], [data-agy-kali-flyout], [data-agy-kali-base-flyout]'
      )
    ) {
      // Stop pointerdown/mousedown at window capture so Base-UI/Radix outside-click
      // dismiss never tears down the submenu before the item's click handler runs.
      ev.stopPropagation();
    }
  }

  window.addEventListener("pointerdown", onFlyoutPointerGuard, true);
  window.addEventListener("mousedown", onFlyoutPointerGuard, true);
  const SETTINGS_WHEEL_SCROLLER_SELECTOR =
    "#agy-settings-accounts-view, #agy-settings-mods-view, #agy-settings-multimonitor-view, [role='dialog'] [data-agy-settings-host='panel']";

  function onSettingsWheelGuard(ev) {
    if (!ev || ev.ctrlKey) return;
    const target = ev.target;
    if (!target || typeof target.closest !== "function") return;
    const scroller = target.closest(SETTINGS_WHEEL_SCROLLER_SELECTOR);
    if (!scroller) return;
    ev.stopPropagation();
  }

  document.addEventListener("wheel", onSettingsWheelGuard, { capture: true, passive: true });
  document.addEventListener("pointerdown", onGlobalPointerDown, true);
  document.addEventListener("keydown", onGlobalKeyDown, true);
  document.addEventListener("focusin", onComposerInteract, true);
  const modelPickerTimers = [];
  const clearModelPickerTimers = () => {
    while (modelPickerTimers.length > 0) {
      clearTimeout(modelPickerTimers.pop());
    }
  };
  const onModelPickerClick = (ev) => {
    const t = ev?.target;
    if (!t || typeof t.closest !== "function") return;
    const settingsRelevant = t.closest('[data-testid="settings-sidebar"], [role="dialog"]');
    if (settingsRelevant) {
      queueMicrotask(() => {
        try { ensureSettingsAccountsTab(false); } catch {}
      });
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          try { ensureSettingsAccountsTab(false); } catch {}
        });
      }
    }
    const relevant = t.closest(
      '[data-testid="model-selector-trigger"], [data-testid="model-selector-view-usage"], [data-testid="model-selector-orchestrator"], [role="listbox"], [role="menu"], .surface-composer-card'
    );
    if (!relevant) return;
    clearModelPickerTimers();
    // One pass after the picker paints, plus one trailing pass for late-mounted rows.
    const pickerPass = () => { enhanceOpenModelDropdown(); enhanceOpenUsagePopup(); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(pickerPass);
    else queueMicrotask(pickerPass);
    modelPickerTimers.push(setTimeout(pickerPass, 120));
  };
  const onSidebarViewUsageClick = (ev) => {
    const target = ev?.target;
    if (!target || typeof target.closest !== "function") return;
    if (!isSidebarViewUsageButton(target)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (menuOpen) closeMenu();
    openSidebarUsageModal();
  };
  document.addEventListener("click", onSidebarViewUsageClick, true);
  document.addEventListener("click", onModelPickerClick, true);

  let popupInstantObserver = null;
  let instantSyncRunning = false;
  if (typeof MutationObserver === "function" && document.body) {
    const MODEL_PICKER_SEL =
      '[data-testid="model-selector-scroll-container"], [data-testid="orchestrator-picker-default"], [data-testid="orchestrator-picker-row"]';
    const USAGE_PANEL_SEL = '[data-testid="model-quota-panel"]';
    const SETTINGS_SEL = '[data-testid="settings-sidebar"], [role="dialog"]';
    const pendingInstant = { timer: null, dropdown: false, usage: false, settings: false };
    popupInstantObserver = new MutationObserver((mutations) => {
      if (document.hidden || instantSyncRunning) return;
      let needDropdown = false;
      let needUsage = false;
      let needSettings = false;
      let needCloseFlyouts = false;
      const flyoutOpen = Boolean(
        activeKaliFlyout ||
          activeEffortFlyout ||
          document.querySelector?.(MODEL_FLYOUT_SELECTOR)
      );
      for (const m of mutations) {
        if (flyoutOpen && !needCloseFlyouts && m.removedNodes && m.removedNodes.length > 0) {
          for (const node of m.removedNodes) {
            if (!node || node.nodeType !== 1) continue;
            if (node.matches?.(MODEL_PICKER_SEL) || node.querySelector?.(MODEL_PICKER_SEL)) {
              if (!document.querySelector?.(MODEL_PICKER_SEL)) {
                needCloseFlyouts = true;
                break;
              }
            }
          }
        }
        for (const node of m.addedNodes) {
          if (!node || node.nodeType !== 1) continue;
          const isOwn =
            (typeof node.id === "string" && node.id.startsWith("agy-")) ||
            node.getAttribute?.("data-agy-own") === "1" ||
            node.closest?.('[data-agy-own="1"], #agy-settings-accounts-view, #agy-settings-mods-view, #agy-settings-multimonitor-view, #agy-appearance-panel, #agy-models-persona-panel');
          if (!needDropdown && (node.matches?.(MODEL_PICKER_SEL) || node.querySelector?.(MODEL_PICKER_SEL))) {
            needDropdown = true;
          }
          if (!needUsage && (node.matches?.(USAGE_PANEL_SEL) || node.querySelector?.(USAGE_PANEL_SEL))) {
            needUsage = true;
          }
          if (
            !needSettings &&
            !isOwn &&
            (node.matches?.(SETTINGS_SEL) ||
              node.querySelector?.(SETTINGS_SEL) ||
              node.closest?.('[data-testid="settings-sidebar"], [role="dialog"]'))
          ) {
            needSettings = true;
          }
          if (needDropdown && needUsage && needSettings) break;
        }
        if (needDropdown && needUsage && needSettings) break;
      }
      if (needSettings && !document.querySelector?.(SETTINGS_SEL)) needSettings = false;
      if (!needDropdown && !needUsage && !needSettings && !needCloseFlyouts) return;
      if (needCloseFlyouts) {
        // Closing must not lag behind the picker being removed.
        try {
          if (typeof clearModelPickerTimers === "function") clearModelPickerTimers();
          closeAllModelFlyouts();
        } catch {}
      }
      pendingInstant.dropdown = pendingInstant.dropdown || needDropdown;
      pendingInstant.usage = pendingInstant.usage || needUsage;
      pendingInstant.settings = pendingInstant.settings || needSettings;
      if (pendingInstant.timer) return;
      // Coalesce a mutation burst into one trailing pass.
      pendingInstant.timer = setTimeout(() => {
        const p = { ...pendingInstant };
        pendingInstant.timer = null;
        pendingInstant.dropdown = pendingInstant.usage = pendingInstant.settings = false;
        instantSyncRunning = true;
        try {
          if (p.dropdown) {
            enhanceOpenModelDropdown();
            syncComposerModelTriggerLabel();
          }
          if (p.usage) enhanceOpenUsagePopup();
          if (p.settings) ensureSettingsAccountsTab(true);
        } catch {} finally {
          instantSyncRunning = false;
        }
      }, 16);
    });
    popupInstantObserver.observe(document.body, { childList: true, subtree: true });
  }

  function hydrateConfigAppearance(cfg, { forceTheme = false } = {}) {
    if (cfg?.theme && typeof cfg.theme === "object") {
      let prevThemeJson = null;
      try {
        prevThemeJson = window.localStorage?.getItem(THEME_STORAGE_KEY);
      } catch {}
      // Seed theme only when this host has no local theme yet so desktop/laptop/devbox keep separate themes.
      if (prevThemeJson === null) {
        try {
          window.localStorage?.setItem(THEME_STORAGE_KEY, JSON.stringify(cfg.theme));
        } catch {}
      } else if (forceTheme) {
        try {
          const parsedLocal = JSON.parse(prevThemeJson);
          if (!parsedLocal || typeof parsedLocal !== "object") {
            window.localStorage?.setItem(THEME_STORAGE_KEY, JSON.stringify(cfg.theme));
          }
        } catch {}
      }
    }
    if (cfg?.background && typeof cfg.background === "object") {
      let existingLocalBg = null;
      try {
        existingLocalBg = window.localStorage?.getItem("agy.customBackground.v1");
      } catch {}
      if (existingLocalBg === null) {
        if (cfg.background.id && cfg.background.id !== "none") {
          try {
            window.localStorage?.setItem(SAVED_BG_BEFORE_DISABLE_KEY, JSON.stringify(cfg.background));
          } catch {}
        }
        if (isModEnabled("customTheme")) {
          try {
            window.localStorage?.setItem("agy.customBackground.v1", JSON.stringify(cfg.background));
          } catch {}
          if (window.__agyBackgrounds && typeof window.__agyBackgrounds.setConfig === "function") {
            window.__agyBackgrounds.setConfig(cfg.background, { persist: false });
          }
        }
      }
    }
    syncModsRuntime();
    if (modsTabActive) renderModsViewContent();
  }

  if (window.agyAccountBridge?.onStateChange) {
    unsubscribeBridge = window.agyAccountBridge.onStateChange((nextState) => {
      const applied = applyStatusSnapshot(nextState);
      usageFetchedAt = 0;
      void refreshPersonaStateCache?.();
      void refreshProvidersStateCache?.();
      void refreshTokenmaxxingStateCache?.();
      ensureOnboardingStorageAccepted(applied?.activeEmail || null);
      scheduleAccountUiRender();
      lastFullWalkAt = 0;
      scheduleDomScan();
      void Promise.all([refreshConfigAndIdentity(), refreshUsage(true)]).then(() => {
        hydrateConfigAppearance(latestConfig);
        scheduleAccountUiRender();
        if (modsTabActive) renderModsViewContent();
        lastFullWalkAt = 0;
        scheduleDomScan();
      });
    });
  }

  function findNativeSidebarButton(matchFn) {
    const candidates = document.querySelectorAll("button, a, [role='button']");
    for (const el of candidates) {
      if (!(el instanceof HTMLElement)) continue;
      if (
        el.closest(
          `#${MENU_ID}, #${SIDEBAR_PROFILE_BAR_ID}, #${ACCOUNTS_VIEW_ID}, #${MODS_VIEW_ID}, #${MM_VIEW_ID}, #agy-browser-tabstrip, #agy-sidebar-context-menu, [role='dialog']`
        )
      ) {
        continue;
      }
      if (matchFn(el)) return el;
    }
    return null;
  }

  function clickNativeSettingsButton() {
    const btn =
      document.querySelector("[data-agy-hidden-native-settings='1']") ||
      findNativeSidebarButton(isNativeSidebarSettingsButton);
    if (btn) btn.click();
    return Boolean(btn);
  }

  function clickNativeSshButton() {
    const btn = findNativeSidebarButton((el) => {
      if (el.dataset?.agyRole === "ssh-pill") return true;
      const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
      return /^ssh:\s*\S+/i.test(txt) && txt.length <= 48;
    });
    if (btn) btn.click();
    return Boolean(btn);
  }

  function openAccountsSettingsFromUi() {
    const tryActivate = () => {
      const latest = findSettingsNavInfo();
      if (latest) {
        showAccountsView(latest);
        return true;
      }
      return false;
    };
    if (tryActivate()) return;
    clickNativeSettingsButton();
    queueMicrotask(() => {
      if (tryActivate()) return;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (tryActivate()) return;
          setTimeout(() => { tryActivate(); }, 180);
        });
      } else {
        setTimeout(() => { tryActivate(); }, 180);
      }
    });
  }

  function openMultiMonitorSettingsFromUi() {
    const tryActivate = () => {
      const latest = findSettingsNavInfo();
      if (latest) {
        showMultiMonitorView(latest);
        return true;
      }
      return false;
    };
    if (tryActivate()) return;
    clickNativeSettingsButton();
    queueMicrotask(() => {
      if (tryActivate()) return;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (tryActivate()) return;
          setTimeout(() => { tryActivate(); }, 180);
        });
      } else {
        setTimeout(() => { tryActivate(); }, 180);
      }
    });
  }

  function openAppearanceSettingsFromUi() {
    const activateAppearanceTab = (nav) => {
      if (!nav) return false;
      hideAccountsView();
      hideModsView();
      hideMultiMonitorView();
      const appBtn = nav.siblingBtns?.find((b) => getCleanNavButtonLabel(b) === "appearance");
      lastClickedSettingsTab = "appearance";
      if (appBtn) {
        try {
          appBtn.click();
        } catch {}
      }
      syncAppearancePanel(nav);
      return Boolean(appBtn);
    };
    const tryActivate = () => activateAppearanceTab(findSettingsNavInfo());
    if (tryActivate()) return;
    clickNativeSettingsButton();
    queueMicrotask(() => {
      if (tryActivate()) return;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (tryActivate()) return;
          setTimeout(() => {
            if (tryActivate()) return;
            setTimeout(() => { tryActivate(); }, 240);
          }, 180);
        });
      } else {
        setTimeout(() => {
          if (tryActivate()) return;
          setTimeout(() => { tryActivate(); }, 240);
        }, 180);
      }
    });
  }

  const RESERVED_ROUTE_SEGMENTS = new Set(["new", "untitled", "settings", "home", "login", "onboarding"]);

  function parseOpenSplitIds(pathname, search) {
    let m = /\/c\/([^/?#]+)/.exec(String(pathname || ""));
    if (!m && typeof window !== "undefined") {
      m = /\/c\/([^/?#]+)/.exec(String(window.location?.hash || ""));
    }
    const ids = [];
    if (m && m[1]) {
      for (const part of m[1].split(/\+|%2b/i)) {
        let dec = part;
        try {
          dec = decodeURIComponent(part);
        } catch {}
        const clean = String(dec || "").trim();
        if (!clean || RESERVED_ROUTE_SEGMENTS.has(clean.toLowerCase())) continue;
        if (!ids.includes(clean)) ids.push(clean);
      }
    }
    let focused = "";
    try {
      const sp = new URLSearchParams(String(search || ""));
      focused = String(sp.get("focused") || "").trim();
      if (focused && RESERVED_ROUTE_SEGMENTS.has(focused.toLowerCase())) focused = "";
    } catch {}
    return { ids, focused };
  }

  function filterValidSplitIds(rawIds, keepId = "") {
    const out = [];
    const seen = new Set();
    let knownIds = null;
    try {
      const list = window.__agyConversationStore?.getList?.();
      if (Array.isArray(list) && list.length > 0) {
        knownIds = new Set(list.map((c) => String(c?.id || c?.cascadeId || c?.conversationId || "").trim()).filter(Boolean));
      }
    } catch {}
    const keep = String(keepId || "").trim();
    for (const raw of Array.isArray(rawIds) ? rawIds : []) {
      const id = String(raw || "").trim();
      if (!id || seen.has(id) || RESERVED_ROUTE_SEGMENTS.has(id.toLowerCase())) continue;
      if (knownIds && !knownIds.has(id) && id !== keep) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function navigateSpaPath(targetPath) {
    if (!targetPath) return;
    const current = `${window.location.pathname || ""}${window.location.search || ""}`;
    if (current === targetPath) return;
    const qIdx = targetPath.indexOf("?");
    const pathname = qIdx >= 0 ? targetPath.slice(0, qIdx) : targetPath;
    const search = qIdx >= 0 ? targetPath.slice(qIdx) : "";
    const parsed = parseOpenSplitIds(pathname, search);
    window.__agyBackgrounds?.pauseFor?.(350);
    if (parsed.ids.length > 0) {
      window.__agyTabStrip?.applyActiveTabOptimistic?.(parsed.ids);
    }
    window.history.pushState(null, "", targetPath);
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.__agyDomBus?.emitRouteChange?.({ pathname: targetPath, source: "live:navigateSpaPath" });
  }

  function clickNativeConversationRow(convId) {
    if (!convId) return false;
    const escaped = String(convId).replace(/["\\]/g, "\\$&");
    const row = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${escaped}"]`);
    const link = row?.querySelector?.('a[href*="/c/"]') || document.querySelector(`a[href="/c/${escaped}"]`);
    if (link && typeof link.click === "function") {
      link.click();
      return true;
    }
    return false;
  }

  function clickNativeSelector(selector) {
    const el = document.querySelector(selector);
    if (el && typeof el.click === "function") {
      el.click();
      return true;
    }
    return false;
  }

  function getActiveMultiMonitorBridge() {
    return window.agyMultiMonitorBridge || window.__agyMmHotBridge || null;
  }

  function syncTabStripProfileAndMm() {
    const strip = window.__agyTabStrip;
    if (!strip) return;
    const name = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
    const plan = getActiveAccountPlanLabel();
    const avatarUrl = getAvatarUrl();
    if (typeof strip.setProfileInfo === "function") {
      strip.setProfileInfo({ name, plan, displayName: name, planLabel: plan, avatarUrl });
    }
    const mmState = window.__agyMultiMonitorUi?.getState?.();
    if (mmState && typeof strip.setMultiMonitorInfo === "function") {
      const tabMonitors = {};
      for (const id of mmState.partition?.primaryIds || mmState.primaryIds || []) tabMonitors[id] = 1;
      for (const id of mmState.partition?.secondaryIds || mmState.secondaryIds || []) tabMonitors[id] = 2;
      const enabled = Boolean(mmState.config?.enabled || mmState.enabled);
      const px = Number(mmState.bounds?.primary?.x);
      const sx = Number(mmState.bounds?.secondary?.x);
      const swapMonitors =
        Number.isFinite(px) && Number.isFinite(sx) && px !== sx
          ? px > sx
          : Boolean(mmState.swapMonitors || mmState.config?.swapMonitors || window.__agyMmHint?.swapMonitors);
      const windowRole =
        mmState.windowRole === "primary" || mmState.windowRole === "secondary"
          ? mmState.windowRole
          : window.__agyWindowRole === "primary" || window.__agyWindowRole === "secondary"
            ? window.__agyWindowRole
            : "primary";
      const hasTwoWindows = Boolean(
        enabled &&
          mmState.secondaryOpen !== false &&
          (!Array.isArray(mmState.displays) || mmState.displays.length >= 2) &&
          (mmState.secondaryOpen ||
            mmState.windows?.secondary ||
            mmState.secondaryWindowId ||
            (Array.isArray(mmState.partition?.secondaryIds) && mmState.partition.secondaryIds.length > 0))
      );
      strip.setMultiMonitorInfo({
        active: hasTwoWindows,
        windowRole,
        swapMonitors,
        enabled,
        tabMonitors,
        paneAssignments: tabMonitors,
        bounds: mmState.bounds || null,
        displays: Array.isArray(mmState.displays) ? mmState.displays : [],
      });
    }
  }

  let voiceAgentHandle = null;
  function ensureVoiceAgentUi() {
    if (voiceAgentHandle) return voiceAgentHandle;
    const mod = window.__agyVoiceAgentUi;
    if (!mod || typeof mod.createVoiceAgentUi !== "function") return null;
    voiceAgentHandle = mod.createVoiceAgentUi({
      window,
      document,
      apiFetch: personaApiFetch,
      isEnabled: () => isModEnabled("voiceAgent"),
      getConversationId: () => getActiveConversationId(),
    });
    voiceAgentHandle.init();
    return voiceAgentHandle;
  }

  let tabStripAndMmBound = false;
  function initMultiMonitorAndTabStrip() {
    ensureVoiceAgentUi();
    if (isModEnabled("multiMonitor") && window.__agyMultiMonitorUi?.init) {
      window.__agyMultiMonitorUi.setCallbacks?.({
        onStateChange: () => {
          syncTabStripProfileAndMm();
          ensureSidebarProfileBar();
          if (mmTabActive) renderMultiMonitorViewContent();
        },
        onRender: () => {
          syncTabStripProfileAndMm();
        },
      });
      window.__agyMultiMonitorUi.init({
        onStateChange: () => {
          syncTabStripProfileAndMm();
          ensureSidebarProfileBar();
          if (mmTabActive) renderMultiMonitorViewContent();
        },
        onRender: () => {
          syncTabStripProfileAndMm();
        },
      });
    }

    if (isModEnabled("browserTabBar") && window.__agyTabStrip?.init) {
      const handleSelectConversation = (convId, _tab, ev) => {
        if (!convId) return;
        const { ids } = parseOpenSplitIds(window.location.pathname, window.location.search);
        if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) {
          const merged = filterValidSplitIds(ids.includes(convId) ? ids : [...ids, convId], convId);
          navigateSpaPath(`/c/${merged.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(convId)}`);
          return;
        }
        if (ids.length > 1 && ids.includes(convId)) {
          const validIds = filterValidSplitIds(ids, convId);
          // Focus inside existing split view without tearing siblings apart.
          navigateSpaPath(`/c/${validIds.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(convId)}`);
          return;
        }
        if (!clickNativeConversationRow(convId)) {
          navigateSpaPath(`/c/${encodeURIComponent(convId)}`);
        }
      };

      const handleOpenSplitPane = (convId) => {
        if (!convId) return;
        const { ids } = parseOpenSplitIds(window.location.pathname, window.location.search);
        const merged = filterValidSplitIds(ids.includes(convId) ? ids : [...ids, convId], convId);
        navigateSpaPath(`/c/${merged.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(convId)}`);
      };

      const handleCloseSplitPane = (convId) => {
        if (!convId) return;
        const { ids } = parseOpenSplitIds(window.location.pathname, window.location.search);
        const remaining = ids.filter((id) => id !== convId);
        if (remaining.length > 1) {
          navigateSpaPath(`/c/${remaining.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(remaining[0])}`);
        } else if (remaining.length === 1) {
          navigateSpaPath(`/c/${encodeURIComponent(remaining[0])}`);
        } else {
          navigateSpaPath("/");
        }
      };

      const handleFocusOnlyTab = (convId) => {
        if (!convId) return;
        navigateSpaPath(`/c/${encodeURIComponent(convId)}`);
        const mmBridge = getActiveMultiMonitorBridge();
        if (mmBridge && typeof mmBridge.reportWindowPanes === "function") {
          const role =
            window.__agyMultiMonitorUi?.getState?.()?.windowRole === "secondary"
              ? "secondary"
              : "primary";
          void Promise.resolve(
            mmBridge.reportWindowPanes({
              role,
              ids: [convId],
              focusedId: convId,
              url: `/c/${encodeURIComponent(convId)}`,
            })
          ).catch(() => {});
        }
      };

      const handleCloseTab = (convId) => {
        if (!convId) return;
        const { ids } = parseOpenSplitIds(window.location.pathname, window.location.search);
        if (ids.includes(convId)) {
          const remaining = ids.filter((id) => id !== convId);
          if (remaining.length > 0) {
            navigateSpaPath(`/c/${remaining.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(remaining[0])}`);
          } else {
            navigateSpaPath("/");
          }
        }
      };

      const handleNewChat = () => {
        if (!clickNativeSelector('[data-testid="new-conversation-button"]')) {
          navigateSpaPath("/");
        }
      };

      const handleMoveToMonitor = (convId, side, opts) => {
        const normalized = side === 2 || side === "secondary" ? "secondary" : "primary";
        const bridge = getActiveMultiMonitorBridge();
        const autoEnable = Boolean(opts && opts.autoEnable);
        if (bridge && typeof bridge.moveConversation === "function") {
          const mmEnabled = Boolean(window.__agyMultiMonitorUi?.getState?.()?.config?.enabled);
          if (autoEnable && !mmEnabled && bridge.moveConversation.length < 3 && typeof bridge.setEnabled === "function") {
            void Promise.resolve(bridge.setEnabled(true))
              .then(() => bridge.moveConversation(convId, normalized))
              .catch(() => {});
            return;
          }
          void Promise.resolve(
            bridge.moveConversation(convId, normalized, autoEnable ? { autoEnable: true } : undefined)
          ).catch(() => {});
        }
      };

      const name = latestIdentity?.displayName || DEFAULT_DISPLAY_NAME;
      const plan = getActiveAccountPlanLabel();
      window.__agyTabStrip.setCallbacks?.({
        openSettings: () => {
          clickNativeSettingsButton();
        },
        openSsh: () => {
          clickNativeSshButton();
        },
        onOpenSearch: () => {
          clickNativeSelector('[aria-label="Search Conversations"]');
        },
        onOpenAutomations: () => {
          clickNativeSelector('[data-testid="automations-button"]');
        },
        onOpenPlugins: () => {
          clickNativeSelector('[data-testid="plugins-button"]');
        },
        openProfileMenu: (anchorEl) => {
          handleProfileTriggerClick(anchorEl);
        },
        toggleMultiMonitor: () => {
          const bridge = getActiveMultiMonitorBridge();
          const cur = Boolean(window.__agyMultiMonitorUi?.getState?.()?.config?.enabled);
          if (bridge && typeof bridge.setEnabled === "function") {
            const pinnedIds =
              !cur && typeof window.__agyTabStrip?.getPinnedIds === "function"
                ? window.__agyTabStrip.getPinnedIds()
                : undefined;
            void Promise.resolve(bridge.setEnabled(!cur, pinnedIds ? { pinnedIds } : undefined)).catch(() => {});
          } else {
            openMultiMonitorSettingsFromUi();
          }
        },
        openMultiMonitorSettings: () => {
          openMultiMonitorSettingsFromUi();
        },
        onSelectTab: handleSelectConversation,
        openConversation: handleSelectConversation,
        onOpenSplitPane: handleOpenSplitPane,
        onCloseSplitPane: handleCloseSplitPane,
        onFocusOnlyTab: handleFocusOnlyTab,
        onOpenAllPinnedSplit: (pinnedIds) => {
          const ids = filterValidSplitIds(pinnedIds);
          if (ids.length === 0) return;
          if (ids.length === 1) {
            navigateSpaPath(`/c/${encodeURIComponent(ids[0])}`);
            return;
          }
          const curFocused = parseOpenSplitIds(window.location.pathname, window.location.search).focused;
          const focusedId = curFocused && ids.includes(curFocused) ? curFocused : ids[0];
          navigateSpaPath(`/c/${ids.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(focusedId)}`);
        },
        onOpenAllPinnedAcrossMonitors: (pinnedIds) => {
          const ids = filterValidSplitIds(pinnedIds);
          if (ids.length === 0) return;
          const bridge = window.agyMultiMonitorBridge || window.__agyMmHotBridge || null;
          if (bridge && typeof bridge.setEnabled === "function") {
            if (ids.length >= 2) {
              const splitIdx = Math.ceil(ids.length / 2);
              const primaryIds = ids.slice(0, splitIdx);
              navigateSpaPath(
                `/c/${primaryIds.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(primaryIds[0])}`
              );
            }
            void Promise.resolve(
              bridge.setEnabled(true, { pinnedIds: ids, replaceKnown: true, workflowMode: "even-split" })
            ).catch(() => {});
            return;
          }
          if (ids.length === 1) {
            navigateSpaPath(`/c/${encodeURIComponent(ids[0])}`);
            return;
          }
          navigateSpaPath(`/c/${ids.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(ids[0])}`);
        },
        onDropSplitPane: (convId, zone) => {
          if (!convId) return;
          const { ids } = parseOpenSplitIds(window.location.pathname, window.location.search);
          const rest = ids.filter((id) => id !== convId);
          const nextIds = filterValidSplitIds(zone === "left" ? [convId, ...rest] : [...rest, convId], convId);
          navigateSpaPath(`/c/${nextIds.map(encodeURIComponent).join("+")}?focused=${encodeURIComponent(convId)}`);
        },
        onCloseTab: handleCloseTab,
        onNewChat: handleNewChat,
        newConversation: handleNewChat,
        onMoveToMonitor: handleMoveToMonitor,
        moveToMonitor: handleMoveToMonitor,
        getProfileSummary: () => ({
          name,
          plan,
          displayName: name,
          planLabel: plan,
          avatarUrl: getAvatarUrl(),
        }),
        onStateChange: () => {
          ensureSidebarProfileBar();
        },
      });
      if (!tabStripAndMmBound) {
        tabStripAndMmBound = true;
        window.__agyTabStrip.init();
      } else {
        window.__agyTabStrip.mount?.();
        window.__agyTabStrip.refresh?.();
      }
      syncTabStripProfileAndMm();
    }
  }

  // Inject settings, profile bar, and theme immediately at startup without waiting for async RPCs.
  ensureOnboardingStorageAccepted(null);
  runDomPass(true);
  initMultiMonitorAndTabStrip();
  let tabAutocompleteHandle = null;
  if (window.__agyTabAutocomplete && typeof window.__agyTabAutocomplete.createTabAutocomplete === "function") {
    try {
      tabAutocompleteHandle = window.__agyTabAutocomplete.createTabAutocomplete({
        isEnabled: () => isModEnabled("tabAutocomplete"),
        requestCompletion: async (payload, signal) => {
          const hot = window.__agyMmHotBridge;
          if (hot && typeof hot.tabComplete === "function") {
            return hot.tabComplete(payload, signal);
          }
          if (typeof window.electronNative?.agyTabComplete === "function") {
            return window.electronNative.agyTabComplete(payload);
          }
          return { suggestion: "" };
        },
      });
    } catch {}
  }
  void Promise.all([refreshStatus(), refreshConfigAndIdentity(), refreshUsage(false)]).then(() => {
    hydrateConfigAppearance(latestConfig, { forceTheme: true });
    ensureOnboardingStorageAccepted(latestStatus?.activeEmail || null);
    scheduleAccountUiRender();
    syncTabStripProfileAndMm();
    if (modsTabActive) renderModsViewContent();
    if (mmTabActive) renderMultiMonitorViewContent();
    runDomPass(true);
  });

  const onNativeModelOptionClick = (ev) => {
    if (!ev?.isTrusted || Date.now() <= suppressNativePersonaClearUntil) return;
    if (!isModEnabled("personaMod") || !cachedPersonaState?.activeVariantId) return;
    const target = ev.target;
    if (!target || typeof target.closest !== "function") return;
    if (
      target.closest(
        `[data-agy-persona-list="1"], [data-agy-persona-option="1"], [data-agy-provider-flyout], [data-agy-kali-flyout], [data-agy-kali-base-flyout], [data-agy-effort-flyout], [data-testid="agy-model-selector-effort-flyout"], [data-testid="model-selector-view-usage"], #${SIDEBAR_USAGE_MODAL_BACKDROP_ID}`
      ) ||
      isSidebarViewUsageButton(target)
    ) {
      return;
    }
    const matched = target.closest(
      '[data-testid="model-selector-effort-option"], [data-testid="model-selector-item"], [data-testid="orchestrator-picker-default"], [data-testid="orchestrator-picker-row"], [data-testid="orchestrator-picker-effort"], [data-testid="model-selector-picker-row"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'
    );
    if (!matched) return;
    const matchedTestId = String(matched.getAttribute?.("data-testid") || "");
    const isModelSelectorTestId =
      matchedTestId.startsWith("model-selector-") || matchedTestId.startsWith("orchestrator-picker-");
    if (
      !isModelSelectorTestId &&
      !matched.closest?.('[data-testid="model-selector-scroll-container"], [data-testid="orchestrator-picker-default"], [data-testid="orchestrator-picker-row"], [data-testid="model-selector-effort-header"]')
    ) {
      return;
    }
    if (matched.getAttribute?.("data-testid") === "model-selector-orchestrator") return;
    setTriggerOrchPinned(false);
    const curConvId = getActiveConversationId();
    if (typeof clearPinnedOrchestratorVariant === "function") {
      clearPinnedOrchestratorVariant(curConvId);
    }
    personaMutationSeq += 1;
    personaStateFetchGen += 1;
    const clearTs = Date.now();
    if (curConvId) {
      personaStateCacheByConv.delete(curConvId);
      if (latestConfig?.personaMod?.threadVariants && typeof latestConfig.personaMod.threadVariants === "object") {
        const nextTv = { ...latestConfig.personaMod.threadVariants };
        nextTv[curConvId] = { activeVariantId: "", thinkingLevel: "", updatedAtMs: clearTs };
        latestConfig = {
          ...latestConfig,
          personaMod: { ...latestConfig.personaMod, threadVariants: nextTv },
        };
      }
    }
    const nextThreadVariants =
      cachedPersonaState?.threadVariants && typeof cachedPersonaState.threadVariants === "object"
        ? { ...cachedPersonaState.threadVariants }
        : {};
    if (curConvId) {
      nextThreadVariants[curConvId] = { activeVariantId: "", thinkingLevel: "", updatedAtMs: clearTs };
    }
    recordLocalModelSwitch(curConvId, "", "");
    cachedPersonaState = {
      ...cachedPersonaState,
      activeVariantId: "",
      thinkingLevel: "",
      threadVariants: nextThreadVariants,
      pendingNewThreadVariant: curConvId ? cachedPersonaState.pendingNewThreadVariant : null,
    };
    for (const activeEl of document.querySelectorAll('[data-agy-persona-active="1"]')) {
      activeEl.removeAttribute("data-agy-persona-active");
    }
    syncComposerModelTriggerLabel();
    void savePersonaConfigPatch({ activeVariantId: "", thinkingLevel: "", conversationId: curConvId }).catch(() => {});
  };
  document.addEventListener("click", onNativeModelOptionClick, true);

  const isBlockingBackdropVisible = (id) => {
    const el = document.getElementById(id);
    if (!el || el.hidden) return false;
    let cs = null;
    try {
      if (typeof getComputedStyle === "function") {
        cs = getComputedStyle(el);
      }
    } catch {}
    if (cs) {
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      if (cs.position !== "fixed" && "offsetParent" in el && el.offsetParent === null) return false;
      return true;
    }
    if (el.style && el.style.display === "none") return false;
    if ("offsetParent" in el && el.offsetParent === null) return false;
    return true;
  };

  const activatePinnedTabIndex = (idx) => {
    if (!Number.isInteger(idx) || idx < 0 || idx > 9) return false;
    if (isBlockingBackdropVisible(ADD_ACCOUNT_BACKDROP_ID) || isBlockingBackdropVisible(SETUP_BACKDROP_ID)) {
      return false;
    }
    const strip = document.getElementById("agy-browser-tabstrip");
    let tabs = [];
    if (strip && !strip.hidden) {
      let stripVisible = true;
      try {
        if (typeof getComputedStyle === "function" && getComputedStyle(strip)?.display === "none") {
          stripVisible = false;
        }
      } catch {}
      if (stripVisible) {
        tabs = Array.from(strip.querySelectorAll?.(".agy-tabstrip-pinned .agy-tab") || []);
        if (tabs.length === 0) {
          tabs = Array.from(strip.querySelectorAll?.(".agy-tab") || []);
        }
      }
    }
    if (tabs.length === 0) {
      tabs = Array.from(
        document.querySelectorAll?.(
          '[data-agy-pinned-order="1"] a, [data-agy-pinned-order="1"] button, [data-agy-pinned-order="1"] [role="button"], [data-agy-hidden-sidebar-pinned="1"] a, [data-agy-hidden-sidebar-pinned="1"] button'
        ) || []
      );
      if (tabs.length > 1) {
        const readOrder = (node) => {
          if (!node) return NaN;
          let raw = node.style?.order;
          if (raw === undefined || raw === "") {
            raw = node.style?.getPropertyValue?.("order");
          }
          if ((raw === undefined || raw === "") && typeof getComputedStyle === "function") {
            try {
              raw = getComputedStyle(node)?.order;
            } catch {}
          }
          if (raw === undefined || raw === null || raw === "") return NaN;
          const n = Number(raw);
          return Number.isFinite(n) ? n : NaN;
        };
        const getVisualOrder = (el) => {
          const host = el.closest?.('[data-agy-pinned-order="1"], [data-agy-hidden-sidebar-pinned="1"]') || el;
          const hostOrder = readOrder(host);
          if (Number.isFinite(hostOrder)) return hostOrder;
          const elOrder = readOrder(el);
          return Number.isFinite(elOrder) ? elOrder : 0;
        };
        const getVisualTop = (el) => {
          const host = el.closest?.('[data-agy-pinned-order="1"], [data-agy-hidden-sidebar-pinned="1"]') || el;
          try {
            const rect = typeof host.getBoundingClientRect === "function" ? host.getBoundingClientRect() : null;
            if (rect && Number.isFinite(rect.top)) return rect.top;
          } catch {}
          return 0;
        };
        tabs = tabs
          .map((el, domIdx) => ({ el, order: getVisualOrder(el), top: getVisualTop(el), domIdx }))
          .sort((a, b) => a.order - b.order || a.top - b.top || a.domIdx - b.domIdx)
          .map((item) => item.el);
      }
    }
    const targetTab = tabs[idx];
    if (!targetTab || typeof targetTab.click !== "function") return false;
    targetTab.click();
    return true;
  };
  window.__agyActivatePinnedTabIndex = activatePinnedTabIndex;

  const onPinnedTabShortcutKeyDown = (ev) => {
    if (!ev?.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.repeat) return;
    let idx = -1;
    if (typeof ev.code === "string" && /^(?:Digit|Numpad)[0-9]$/.test(ev.code)) {
      const d = Number(ev.code.slice(-1));
      idx = d === 0 ? 9 : d - 1;
    } else if (typeof ev.key === "string" && /^[0-9]$/.test(ev.key)) {
      const d = Number(ev.key);
      idx = d === 0 ? 9 : d - 1;
    } else if (typeof ev.keyCode === "number" && ev.keyCode >= 48 && ev.keyCode <= 57) {
      const d = ev.keyCode - 48;
      idx = d === 0 ? 9 : d - 1;
    } else if (typeof ev.keyCode === "number" && ev.keyCode >= 96 && ev.keyCode <= 105) {
      const d = ev.keyCode - 96;
      idx = d === 0 ? 9 : d - 1;
    }
    if (idx < 0 || idx > 9) return;
    if (!activatePinnedTabIndex(idx)) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation?.();
  };
  window.addEventListener("keydown", onPinnedTabShortcutKeyDown, true);

  let lastThreadUrlKey = `${window.location?.pathname || ""}${window.location?.search || ""}${window.location?.hash || ""}`;
  let pendingTriggerSyncRaf = null;
  let activeResumeScrollCleanup = null;

  function findActiveChatScrollContainer() {
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return null;
    const root = document.querySelector?.("main") || document.body;
    if (!root || typeof root.querySelectorAll !== "function") return null;
    const nodes = root.querySelectorAll("div, section, article, ul");
    let best = null;
    let bestArea = 0;
    const candidates = [root, ...Array.from(nodes || [])];
    for (const el of candidates) {
      if (!el || typeof el.scrollHeight !== "number" || typeof el.clientHeight !== "number") continue;
      if (el.clientHeight < 100) continue;
      if (el.scrollHeight <= el.clientHeight + 20) continue;
      if (
        el.closest?.(
          '#agy-browser-tabstrip, .agy-settings-modal, .agy-settings-shell, .agy-settings-nav, .agy-settings-body, [role="dialog"], nav, aside, .surface-composer-card, [data-agy-role="composer"]'
        )
      ) {
        continue;
      }
      let overflowY = "";
      try {
        overflowY = String(window.getComputedStyle?.(el)?.overflowY || "").toLowerCase();
      } catch {}
      if (overflowY !== "auto" && overflowY !== "scroll") continue;
      const area = (el.clientWidth || 1) * el.clientHeight;
      if (area > bestArea) {
        bestArea = area;
        best = el;
      }
    }
    return best;
  }

  function scheduleResumeScrollToBottom(convId) {
    const targetConvId = String(convId || "").trim().toLowerCase();
    if (!targetConvId) return;
    if (typeof activeResumeScrollCleanup === "function") {
      activeResumeScrollCleanup();
      activeResumeScrollCleanup = null;
    }
    let cancelled = false;
    const timers = [];
    const onUserInterrupt = () => {
      cleanup();
    };
    const onUserKeyInterrupt = (ev) => {
      const key = String(ev?.key || "");
      if (key === "PageUp" || key === "Home" || key === "ArrowUp") {
        cleanup();
      }
    };
    const cleanup = () => {
      if (cancelled) return;
      cancelled = true;
      for (const t of timers) clearTimeout(t);
      timers.length = 0;
      window.removeEventListener?.("wheel", onUserInterrupt, true);
      window.removeEventListener?.("touchstart", onUserInterrupt, true);
      window.removeEventListener?.("pointerdown", onUserInterrupt, true);
      window.removeEventListener?.("keydown", onUserKeyInterrupt, true);
      if (activeResumeScrollCleanup === cleanup) {
        activeResumeScrollCleanup = null;
      }
    };
    activeResumeScrollCleanup = cleanup;
    window.addEventListener?.("wheel", onUserInterrupt, { capture: true, passive: true });
    window.addEventListener?.("touchstart", onUserInterrupt, { capture: true, passive: true });
    window.addEventListener?.("pointerdown", onUserInterrupt, { capture: true, passive: true });
    window.addEventListener?.("keydown", onUserKeyInterrupt, { capture: true, passive: true });

    let scroller = null;
    const delays = [0, 120, 350, 700, 1200];
    delays.forEach((ms, i) => {
      const t = setTimeout(() => {
        if (cancelled) return;
        if (getActiveConversationId() !== targetConvId) {
          cleanup();
          return;
        }
        if (!scroller?.isConnected) {
          scroller = findActiveChatScrollContainer();
        }
        if (scroller) {
          scroller.scrollTop = scroller.scrollHeight;
        }
        if (i === delays.length - 1) cleanup();
      }, ms);
      timers.push(t);
    });
  }

  const onThreadUrlChange = () => {
    const urlKey = `${window.location?.pathname || ""}${window.location?.search || ""}${window.location?.hash || ""}`;
    if (urlKey === lastThreadUrlKey) return;
    lastThreadUrlKey = urlKey;
    pendingStickerScan = true;
    const nextConvId = getActiveConversationId();
    const convChanged = nextConvId !== lastActiveConversationId;
    if (nextConvId && convChanged) {
      scheduleResumeScrollToBottom(nextConvId);
    }
    if (convChanged && isModEnabled("personaMod")) {
      // Defer trigger label sync until after React paints the switched thread.
      if (pendingTriggerSyncRaf === null) {
        if (typeof window.requestAnimationFrame === "function") {
          pendingTriggerSyncRaf = window.requestAnimationFrame(() => {
            pendingTriggerSyncRaf = null;
            try { syncComposerModelTriggerLabel(); } catch {}
          });
        } else {
          pendingTriggerSyncRaf = setTimeout(() => {
            pendingTriggerSyncRaf = null;
            try { syncComposerModelTriggerLabel(); } catch {}
          }, 0);
        }
      }
    }
    scheduleDomScan(false);
  };
  const origPushState = typeof window.history?.pushState === "function" ? window.history.pushState : null;
  const origReplaceState = typeof window.history?.replaceState === "function" ? window.history.replaceState : null;
  const wrappedPushState = origPushState
    ? function agyPushState(...args) {
        const ret = origPushState.apply(this, args);
        try { onThreadUrlChange(); } catch {}
        return ret;
      }
    : null;
  const wrappedReplaceState = origReplaceState
    ? function agyReplaceState(...args) {
        const ret = origReplaceState.apply(this, args);
        try { onThreadUrlChange(); } catch {}
        return ret;
      }
    : null;
  if (wrappedPushState) window.history.pushState = wrappedPushState;
  if (wrappedReplaceState) window.history.replaceState = wrappedReplaceState;
  window.addEventListener("popstate", onThreadUrlChange);
  window.addEventListener("hashchange", onThreadUrlChange);
  try {
    const initResumeConvId = getActiveConversationId();
    if (initResumeConvId) scheduleResumeScrollToBottom(initResumeConvId);
  } catch {}

  let lastCooldownExpireRefreshAt = 0;
  const cooldownTickerId = setInterval(() => {
    if (typeof document === "undefined" || document.hidden) return;
    const badges = document.querySelectorAll?.("[data-agy-cooldown-until-ms]");
    if (!badges || badges.length === 0) return;
    const now = Date.now();
    let expiredAny = false;
    for (let i = 0; i < badges.length; i += 1) {
      const el = badges[i];
      const untilMs = Number(el.getAttribute?.("data-agy-cooldown-until-ms") || 0);
      if (!Number.isFinite(untilMs) || untilMs <= 0) {
        el.removeAttribute?.("data-agy-cooldown-until-ms");
        continue;
      }
      const remSec = Math.ceil((untilMs - now) / 1000);
      if (remSec <= 0) {
        el.removeAttribute?.("data-agy-cooldown-until-ms");
        el.remove?.();
        expiredAny = true;
      } else {
        const prefix = el.getAttribute?.("data-agy-cooldown-prefix") ?? "Cooldown ";
        const nextText = `${prefix}${formatCooldown(remSec)}`;
        if (el.textContent !== nextText) {
          el.textContent = nextText;
        }
      }
    }
    if (expiredAny && now - lastCooldownExpireRefreshAt > 5000) {
      lastCooldownExpireRefreshAt = now;
      if (typeof refreshStatus === "function") {
        void Promise.resolve(refreshStatus()).catch(() => {});
      }
    }
  }, 1000);

  window.__agyPatchCleanup = () => {
    try { clearInterval(cooldownTickerId); } catch {}
    if (popupInstantObserver) {
      try { popupInstantObserver.disconnect(); } catch {}
      popupInstantObserver = null;
    }
    try { closeAddAccountModal(); } catch {}
    try { closeAllModelFlyouts(); } catch {}
    if (wrappedPushState && window.history?.pushState === wrappedPushState) {
      window.history.pushState = origPushState;
    }
    if (wrappedReplaceState && window.history?.replaceState === wrappedReplaceState) {
      window.history.replaceState = origReplaceState;
    }
    window.removeEventListener("popstate", onThreadUrlChange);
    window.removeEventListener("hashchange", onThreadUrlChange);
    document.removeEventListener("click", onNativeModelOptionClick, true);
    document.removeEventListener("click", onSidebarViewUsageClick, true);
    document.removeEventListener("click", onModelPickerClick, true);
    window.removeEventListener("keydown", onPinnedTabShortcutKeyDown, true);
    if (window.__agyActivatePinnedTabIndex === activatePinnedTabIndex) {
      delete window.__agyActivatePinnedTabIndex;
    }
    clearModelPickerTimers();
    if (submenuCloseTimer) {
      clearTimeout(submenuCloseTimer);
      submenuCloseTimer = null;
    }
    if (accountUiRafId !== null) {
      if (typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(accountUiRafId);
      } else {
        clearTimeout(accountUiRafId);
      }
      accountUiRafId = null;
    }
    if (scanThrottleTimer) {
      clearTimeout(scanThrottleTimer);
      scanThrottleTimer = null;
    }
    if (idleCallbackId !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleCallbackId);
      idleCallbackId = null;
    }
    if (rafCallbackId !== null && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(rafCallbackId);
      rafCallbackId = null;
    }
    if (idleFallbackTimer) {
      clearTimeout(idleFallbackTimer);
      idleFallbackTimer = null;
    }
    cachedSettingsNavInfo = null;
    if (typeof activeResumeScrollCleanup === "function") {
      activeResumeScrollCleanup();
      activeResumeScrollCleanup = null;
    }
    onboardingGuard.cleanup();
    orchestratorModelRolesPatch.cleanup();
    collabSync.cleanup();
    debugErrorInspector?.cleanup?.();
    localDraftPersistence?.cleanup?.();
    voiceAgentHandle?.destroy?.();
    voiceAgentHandle = null;
    unsubStickerCharData();
    unsubMainChildList();
    window.removeEventListener("pointerdown", onFlyoutPointerGuard, true);
    window.removeEventListener("mousedown", onFlyoutPointerGuard, true);
    document.removeEventListener("wheel", onSettingsWheelGuard, { capture: true });
    document.removeEventListener("pointerdown", onGlobalPointerDown, true);
    document.removeEventListener("keydown", onGlobalKeyDown, true);
    document.removeEventListener("focusin", onComposerInteract, true);
    if (unsubscribeBridge) {
      try {
        unsubscribeBridge();
      } catch {}
    }
    if (unsubLocalAppearance) {
      try {
        unsubLocalAppearance();
      } catch {}
      unsubLocalAppearance = null;
    }
    window.removeEventListener("agy-mm-bridge-ready", bindLocalAppearanceSync);
    if (currentAnchor) cleanupAnchor(currentAnchor);
    hideAccountsView();
    hideModsView();
    hideMultiMonitorView();
    window.__agyTabStrip?.destroy?.({ preserveLayout: true });
    window.__agyMultiMonitorUi?.destroy?.();
    tabAutocompleteHandle?.destroy?.();
    tabAutocompleteHandle = null;
    removeInjectedAccountsTab();
    restoreHiddenNativeSidebarSettings();
    closeAppearanceModal();
    for (const id of [
      MENU_ID,
      SIDEBAR_PROFILE_BAR_ID,
      CHAT_NOTE_ID,
      SETTINGS_TAB_ID,
      SETTINGS_MODS_TAB_ID,
      SETTINGS_MM_TAB_ID,
      ACCOUNTS_VIEW_ID,
      MODS_VIEW_ID,
      MM_VIEW_ID,
      APPEARANCE_PANEL_ID,
      MODELS_PERSONA_PANEL_ID,
      SNOW_MOD_STYLE_ID,
      SETUP_BACKDROP_ID,
      ADD_ACCOUNT_BACKDROP_ID,
      "agy-browser-tabstrip",
      "agy-sidebar-context-menu",
      "agy-sidebar-restore-pill",
      "agy-sidebar-browser-btn",
      "agy-welcome-sync-btn",
      "agy-settings-backgrounds-tab",
      "agy-settings-backgrounds-view",
      "agy-tab-ghost-overlay",
    ]) {
      const el = document.getElementById(id);
      if (el) el.remove();
    }
  };
})();
